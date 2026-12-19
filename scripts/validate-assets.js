/**
 * Gate de publicacion: valida assets y archivos publicados antes de `npm publish`.
 * Uso: node scripts/validate-assets.js (falla con exit 1 si algo no cumple).
 */
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import Ajv2020 from 'ajv/dist/2020.js';
import { assetValidator } from '../src/lib/asset-validator.js';
import { normalizeFallbacks } from '../src/lib/model-config.js';
import { loadEquivalences } from '../src/lib/model-equivalences.js';
import { listPromptRoles, loadPromptBody, PROMPTS_DIR } from '../src/lib/prompt-catalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// --root <dir> opcional: valida una copia del repo (fixtures temporales) en lugar
// del repo real. Default: la carpeta padre de este script (repo real).
// Uso: `--root <dir>` opcional (valida contra una copia del repo, p.ej. fixtures
// temporales). Si `--root` no recibe valor o el dir no existe, falla ruidoso
// (exit != 0; TypeError/ENOENT sin mensaje accionable).
// Alcance: `--root` solo afecta lecturas relativas a ROOT; el gate prompt-bodies
// lee PROMPTS_DIR module-relative de src/lib/prompt-catalog.js (repo real).
const rootArg = process.argv.findIndex((a) => a === '--root');
const ROOT = rootArg !== -1 ? path.resolve(process.argv[rootArg + 1]) : path.join(__dirname, '..');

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

// 4. model-equivalences.json contra schema ajv + normalizeEquivalences (gate).
const equivalencesPath = path.join(ROOT, 'src/assets/config/model-equivalences.json');
const equivalencesSchemaPath = path.join(ROOT, 'src/schemas/model-equivalences-schema.json');
try {
  const equivalences = fs.readJsonSync(equivalencesPath);
  const schema = fs.readJsonSync(equivalencesSchemaPath);
  const compiled = assetValidator.ajv.compile(schema);
  const validSchema = compiled(equivalences);
  if (!validSchema) {
    const detalle = compiled.errors
      .map((err) => `${err.instancePath || '(raíz)'} ${err.message}`)
      .join('; ');
    fail(`model-equivalences-schema: "${equivalencesPath}" no cumple el schema "${equivalencesSchemaPath}". ${detalle}.`);
  } else {
    try {
      const normalized = loadEquivalences(equivalences);
      const roleCount = Object.keys(normalized.roles || {}).length;
      ok(`model-equivalences-schema: "${equivalencesPath}" valido (ajv + normalizeEquivalences), ${roleCount} roles.`);
    } catch (err) {
      fail(`model-equivalences-normalizador: "${equivalencesPath}" pasa el schema pero falla normalizeEquivalences: ${err.message}.`);
    }
  }
} catch (err) {
  fail(`model-equivalences-schema: no se pudo leer "${equivalencesPath}" o el schema "${equivalencesSchemaPath}": ${err.message}.`);
}

// 5. Prompt bodies: exactamente 9 roles, archivos no vacíos y sin frontmatter YAML.
const promptRoles = listPromptRoles();
if (promptRoles.length !== 9) {
  fail(`prompt-bodies: se esperaban 9 roles, se encontraron ${promptRoles.length}: ${promptRoles.join(', ')}.`);
} else {
  let promptsOk = true;
  for (const role of promptRoles) {
    const filePath = path.join(PROMPTS_DIR, `${role}.body.md`);
    let body;
    try {
      body = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      fail(`prompt-bodies: no se pudo leer "${filePath}": ${err.message}`);
      promptsOk = false;
      continue;
    }
    if (body.trim() === '') {
      fail(`prompt-bodies: "${filePath}" esta vacio.`);
      promptsOk = false;
    }
    const firstLine = body.split('\n')[0] || '';
    if (/^---\s*$/.test(firstLine)) {
      fail(`prompt-bodies: "${filePath}" contiene frontmatter YAML (comienza con ---).`);
      promptsOk = false;
    }
  }
  if (promptsOk) ok(`prompt-bodies: 9 roles validos, no vacios y sin frontmatter (${promptRoles.join(', ')}).`);
}

// 5b. contract.schema.json: compilar el meta-schema con ajv y validar un contrato de ejemplo (gate E13).
const contractSchemaPath = path.join(ROOT, 'src/schemas/contract.schema.json');
try {
  const schema = fs.readJsonSync(contractSchemaPath);
  // contract.schema.json declara draft-2020-12; usar una instancia propia de
  // Ajv 2020 (no compartir el ajv draft-07 de assetValidator, gate E13).
  // Ajv2020 trae el meta-schema 2020-12 bajo https sin '#'; el schema lo
  // referencia con http y '#', así que lo registramos bajo esa clave exacta.
  const ajv2020 = new Ajv2020({ allErrors: true, strict: false });
  const meta2020 = ajv2020.getSchema('https://json-schema.org/draft/2020-12/schema');
  ajv2020.addMetaSchema(meta2020.schema, 'http://json-schema.org/draft-2020-12/schema#');
  const compiled = ajv2020.compile(schema);
  const contratoEjemplo = {
    schemaVersion: '1.0.0',
    id: 'catalogo-productos',
    version: '3.8.0',
    title: 'Catálogo de productos',
    kind: 'json',
    schemaRef: 'schemas/catalogo.schema.json',
    samples: ['contracts/catalogo-productos.sample.json'],
    producers: ['g360-master-data'],
    consumers: ['g360-stock-api'],
    dataVersionPointer: '/metadata/contract_version',
    status: 'active',
  };
  const okSchema = compiled(contratoEjemplo);
  if (!okSchema) {
    const detalle = compiled.errors
      .map((err) => `${err.instancePath || '(raíz)'} ${err.message}`)
      .join('; ');
    fail(`contract.schema.json: el contrato de ejemplo no cumple el meta-schema. ${detalle}.`);
  } else {
    ok(`contract.schema.json: meta-schema draft-2020-12 válido y contrato de ejemplo aceptado.`);
  }
} catch (err) {
  fail(`contract.schema.json: no se pudo leer o compilar "${contractSchemaPath}": ${err.message}.`);
}

// 6. Archivos declarados en `files` existen en disco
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
