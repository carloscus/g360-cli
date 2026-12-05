/**
 * Gate de publicacion: valida assets y archivos publicados antes de `npm publish`.
 * Uso: node scripts/validate-assets.js (falla con exit 1 si algo no cumple).
 */
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { assetValidator } from '../src/lib/asset-validator.js';
import { normalizeFallbacks } from '../src/lib/model-config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

let failed = false;
function fail(msg) {
  console.error(`❌ ${msg}`);
  failed = true;
}
function ok(msg) {
  console.log(`✅ ${msg}`);
}

const pkg = fs.readJsonSync(path.join(ROOT, 'package.json'));

// 1. Skills contra schema
const skills = fs.readJsonSync(path.join(ROOT, 'src/assets/config/g360-skills.json'));
const r1 = await assetValidator.validateSkills(skills);
if (r1.valid) ok(`skills-schema: ${skills.skills.length} skills validos`);
else fail(`skills-schema: ${r1.errors.join('; ')}`);

// 2. Snippets contra schema
const snippetsPath = path.join(ROOT, 'src/assets/snippets/snippets.json');
if (fs.existsSync(snippetsPath)) {
  const snippets = fs.readJsonSync(snippetsPath);
  const r2 = await assetValidator.validateSnippets(snippets);
  if (r2.valid) ok(`snippets-schema: ${snippets.snippets.length} snippets validos`);
  else fail(`snippets-schema: ${r2.errors.join('; ')}`);
}

// 3. model-fallbacks.json contra schema ajv + normalizeFallbacks (gate P2).
//    D-7: el schema se publica con el paquete (src/schemas/), este script no;
//    por eso el gate corre aquí y no se empaqueta como consumidor import-time.
const fallbacksPath = path.join(ROOT, 'src/assets/config/model-fallbacks.json');
const schemaPath = path.join(ROOT, 'src/schemas/model-fallbacks-schema.json');
const schemaName = 'model-fallbacks-schema';
try {
  const fallbacks = fs.readJsonSync(fallbacksPath);
  const schema = fs.readJsonSync(schemaPath);
  const compiled = assetValidator.ajv.compile(schema);
  const validSchema = compiled(fallbacks);
  if (!validSchema) {
    const detalle = compiled.errors
      .map((err) => `${err.instancePath || '(raíz)'} ${err.message}`)
      .join('; ');
    fail(
      `model-fallbacks-schema: "${fallbacksPath}" no cumple el schema "${schemaPath}". ${detalle}. Acción: revisar el JSON de fallbacks contra src/schemas/model-fallbacks-schema.json (version 2, roles sin whitespace, primary/fallbacks obligatorios).`
    );
  } else {
    try {
      normalizeFallbacks(fallbacks);
      ok(`model-fallbacks-schema: "${fallbacksPath}" valido (ajv + normalizeFallbacks), ${Object.keys(fallbacks.roles || {}).length} roles.`);
    } catch (err) {
      fail(
        `model-fallbacks-normalizador: "${fallbacksPath}" pasa el schema pero falla normalizeFallbacks: ${err.message}. Acción: el JSON es aceptado por el schema pero no por el normalizador puro (src/lib/model-config.js); revisar primary/fallbacks de los roles.`
      );
    }
  }
} catch (err) {
  fail(
    `model-fallbacks-schema: no se pudo leer "${fallbacksPath}" o el schema "${schemaPath}": ${err.message}. Acción: verificar que ambos archivos existen y son JSON válido.`
  );
}

// 4. Archivos declarados en `files` existen en disco
const positives = (pkg.files || []).filter((f) => !f.startsWith('!'));
for (const f of positives) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) fail(`files: falta en disco "${f}"`);
}
if (!failed) ok(`files: ${positives.length} entradas verificadas en disco`);

// 5. Version sincronizada (package.json <-> opencode-config.json)
const ocPath = path.join(ROOT, 'opencode-config.json');
if (fs.existsSync(ocPath)) {
  const oc = fs.readJsonSync(ocPath);
  if (oc.version === pkg.version) ok(`version: ${pkg.version} sincronizada`);
  else fail(`version: package.json=${pkg.version} vs opencode-config.json=${oc.version}`);
}

if (failed) {
  console.error('\n⛔ validate-assets: publicacion bloqueada. Corrige los errores.');
  process.exit(1);
}
console.log('\n✅ validate-assets: listo para publicar.');
