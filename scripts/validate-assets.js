/**
 * Gate de publicacion: valida assets y archivos publicados antes de `npm publish`.
 * Uso: node scripts/validate-assets.js (falla con exit 1 si algo no cumple).
 */
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import { assetValidator } from '../src/lib/asset-validator.js';
import { normalizeFallbacks } from '../src/lib/model-config.js';
import { ejecutarGate, lineaOk } from '../src/lib/modelos-doc-sync.js';
import { loadEquivalences } from '../src/lib/model-equivalences.js';
import { validarCatalogoModelos, lineaOkModeloCatalog } from '../src/lib/model-catalog.js';
import { listPromptRoles, promptsDir } from '../src/lib/prompt-catalog.js';
import { checkRepoHarness } from '../src/lib/harness-sync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// --root <dir> opcional: valida una copia del repo (fixtures temporales) en lugar
// del repo real. Default: la carpeta padre de este script (repo real).
// Uso: `--root <dir>` opcional (valida contra una copia del repo, p.ej. fixtures
// temporales). Si `--root` no recibe valor o el dir no existe, falla ruidoso
// (exit != 0; TypeError/ENOENT sin mensaje accionable).
// Alcance: `--root` solo afecta lecturas relativas a ROOT. El gate prompt-bodies
// es root-aware: usa checkRepoHarness(ROOT) y si falta
// <root>/src/assets/contract/prompts falla con PROMPTS_DIR_MISSING (mensaje
// accionable). El pin de cardinalidad se lee de src/assets/config/harness-pin.json
// (sharedDocs: 9, promptRoles: 10, promptBodies: 10, sharedInstalledAssets: 10)
// en lugar de hardcodear promptRoles.length !== 10.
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

// 4. modelos-doc-sync: MODELOS.md == model-fallbacks.json (10 roles, orden, familias architect/reviewer distintas).
//    Respeta --root para validar contra una copia temporal (evita race con modelos-doc-sync.test.js).
const modelosRoot = {
  fallbacks: path.join(ROOT, 'src/assets/config/model-fallbacks.json'),
  modelos: path.join(ROOT, 'src/assets/harness/shared/MODELOS.md'),
};
const { ok: modelosOk, lineas: modelosLineas } = ejecutarGate(modelosRoot.fallbacks, modelosRoot.modelos);
for (const l of modelosLineas) console.log(l);
if (!modelosOk) fail(`modelos-doc-sync: drift entre MODELOS.md y model-fallbacks.json. Revisar arriba.`);

// 4b. model-equivalences.json contra schema ajv + normalizeEquivalences (gate).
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

// 4c. model-catalog-snapshot: snapshot vs fallbacks vs equivalences (gate Q-038).
//    Usa el mismo helper puro que `npm test` (src/lib/model-catalog.js), sin
//    duplicar lógica. Respeta --root para validar contra una copia temporal.
const catalogoRoot = {
  snapshotPath: path.join(ROOT, 'src/assets/config/model-catalog.snapshot.json'),
  fallbacksPath: path.join(ROOT, 'src/assets/config/model-fallbacks.json'),
  equivalencesPath: path.join(ROOT, 'src/assets/config/model-equivalences.json'),
};
try {
  const resultado = validarCatalogoModelos(catalogoRoot);
  if (resultado.ok) {
    ok(lineaOkModeloCatalog(resultado.resumen));
  } else {
    for (const e of resultado.errores) fail(`model-catalog-snapshot: ${e}`);
    fail(`model-catalog-snapshot: drift entre snapshot, fallbacks y equivalences. Revisar arriba.`);
  }
} catch (err) {
  fail(`model-catalog-snapshot: no se pudo validar el catálogo: ${err.message}.`);
}

// 5. signature-assets: manifest + hashes de los 3 archivos esperados + version sincronizada con __init__.py.
const EXPECTED_FILES = ['index.js', 'g360_flet/g360_signature.py', 'g360_flet/__init__.py'];
const signatureDir = path.join(ROOT, 'src/assets/signature');
const manifestPath = path.join(signatureDir, 'manifest.json');
let signatureOk = true;
try {
  const manifest = fs.readJsonSync(manifestPath);
  if (!manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files)) {
    fail(`signature-assets: manifest.files debe ser un objeto con los 3 archivos esperados (${EXPECTED_FILES.join(', ')}).`);
    signatureOk = false;
  } else {
    const claves = Object.keys(manifest.files);
    const faltan = EXPECTED_FILES.filter((f) => !claves.includes(f));
    const sobran = claves.filter((f) => !EXPECTED_FILES.includes(f));
    if (faltan.length || sobran.length) {
      fail(`signature-assets: manifest.files claves esperadas ${EXPECTED_FILES.join(', ')}, obtuvo ${JSON.stringify(claves)}${faltan.length ? ' faltan: ' + faltan.join(', ') : ''}${sobran.length ? ' sobran: ' + sobran.join(', ') : ''}.`);
      signatureOk = false;
    } else {
      const initPath = path.join(signatureDir, 'g360_flet', '__init__.py');
      const initSrc = fs.readFileSync(initPath, 'utf8');
      const m = initSrc.match(/^__version__\s*=\s*["']([^"']+)["']/m);
      if (!m) {
        fail(`signature-assets: no se encontro __version__ en "${initPath}".`);
        signatureOk = false;
      } else {
        const initVersion = m[1];
        if (manifest.version !== initVersion) {
          fail(`signature-assets: manifest.version=${manifest.version} != __init__.py __version__=${initVersion}.`);
          signatureOk = false;
        }
      }
      for (const rel of EXPECTED_FILES) {
        const fpath = path.join(signatureDir, rel);
        if (!fs.existsSync(fpath)) {
          fail(`signature-assets: falta en disco "${rel}".`);
          signatureOk = false;
          continue;
        }
        const expected = manifest.files[rel];
        const actual = crypto.createHash('sha256').update(
          fs.readFileSync(fpath, 'utf8').replace(/\r\n/g, '\n'), 'utf8'
        ).digest('hex');
        if (actual !== expected) {
          fail(`signature-assets: hash mismatch "${rel}" (esperado ${expected.slice(0, 12)}... obtuvo ${actual.slice(0, 12)}...).`);
          signatureOk = false;
        }
      }
      if (signatureOk) ok(`signature-assets: v${manifest.version} (${EXPECTED_FILES.length} archivos, hashes ok)`);
    }
  }
} catch (err) {
  fail(`signature-assets: no se pudo leer "${manifestPath}": ${err.message}.`);
  signatureOk = false;
}

// 5b. Prompt bodies: gate root-aware vía checkRepoHarness(ROOT). Si falta
// <root>/src/assets/contract/prompts → FAIL PROMPTS_DIR_MISSING con mensaje
// accionable. La cardinalidad se valida contra harness-pin.json
// (sharedDocs: 9, promptRoles: 10, promptBodies: 10, sharedInstalledAssets: 10).
const pinPath = path.join(ROOT, 'src/assets/config/harness-pin.json');
let pin = null;
try {
  pin = fs.readJsonSync(pinPath);
} catch {
  pin = null;
}

const repoHarness = await checkRepoHarness(ROOT);
if (!repoHarness.ok) {
  for (const err of repoHarness.errors) {
    fail(`prompt-bodies: ${err.message}`);
  }
} else {
  const promptRoles = listPromptRoles(ROOT);
  const expectedPromptRoles = pin ? pin.promptRoles : null;
  if (expectedPromptRoles == null) {
    fail(`prompt-bodies: PIN_MISSING: falta src/assets/config/harness-pin.json con promptRoles.`);
  } else if (promptRoles.length !== expectedPromptRoles) {
    fail(
      `prompt-bodies: se esperaban ${expectedPromptRoles} roles (pin), se encontraron ${promptRoles.length}: ${promptRoles.join(', ')}.`,
    );
  } else {
    let promptsOk = true;
    for (const role of promptRoles) {
      const filePath = path.join(promptsDir(ROOT), `${role}.body.md`);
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
    if (promptsOk) ok(`prompt-bodies: ${promptRoles.length} roles validos, no vacios y sin frontmatter (${promptRoles.join(', ')}).`);
  }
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

// 7. Workspace assets: 5 archivos raíz + template + workspace.json vs schema (ADV-011).
const WORKSPACE_ASSETS = [
  'AGENTS.md',
  'WORKTREES.md',
  'COLA.md',
  'README.md',
  'workspace.json',
  'templates/README_TEMPLATE.md',
];
const workspaceDir = path.join(ROOT, 'src/assets/workspace');
let workspaceOk = true;
for (const rel of WORKSPACE_ASSETS) {
  const fpath = path.join(workspaceDir, rel);
  if (!fs.existsSync(fpath)) {
    fail(`workspace-assets: falta "${rel}" en src/assets/workspace/.`);
    workspaceOk = false;
  }
}
if (workspaceOk) {
  // Validar workspace.json con AJV contra workspace-schema.json.
  const wsPath = path.join(workspaceDir, 'workspace.json');
  const schemaPath = path.join(ROOT, 'src/schemas', 'workspace-schema.json');
  try {
    const ws = fs.readJsonSync(wsPath);
    const schema = fs.readJsonSync(schemaPath);
    // workspace-schema.json declara draft-2020-12; usar Ajv 2020 y registrar el
    // meta-schema bajo la clave exacta que referencia el schema.
    // validateFormats: false porque el schema declara `format: "date-time"`
    // como decorativo (nunca se validó: "unknown format ignored"); silencia el
    // ruido de AJV sin cambiar la semántica de validación.
    const ajv2020 = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
    const meta2020 = ajv2020.getSchema('https://json-schema.org/draft/2020-12/schema');
    ajv2020.addMetaSchema(meta2020.schema, 'http://json-schema.org/draft-2020-12/schema#');
    const compiled = ajv2020.compile(schema);
    const valid = compiled(ws);
    if (!valid) {
      const detalle = (compiled.errors || [])
        .map((err) => `${err.instancePath || '(raíz)'} ${err.message}`)
        .join('; ');
      fail(`workspace-assets: "${wsPath}" no cumple workspace-schema.json. ${detalle}.`);
      workspaceOk = false;
    } else {
      ok(`workspace-assets: ${WORKSPACE_ASSETS.length} archivos presentes y workspace.json válido (v${ws.version}, remote="${ws.remote}")`);
    }
  } catch (err) {
    fail(`workspace-assets: no se pudo leer "${wsPath}" o el schema "${schemaPath}": ${err.message}.`);
    workspaceOk = false;
  }
}

// 8. Workspace catalog example + schema (Q-028b).
const CATALOG_EXAMPLE_PATH = path.join(ROOT, 'src', 'assets', 'workspace', 'examples', 'workspace.catalog.json');
const CATALOG_SCHEMA_PATH = path.join(ROOT, 'src', 'schemas', 'workspace-catalog-schema.json');
try {
  const catalog = fs.readJsonSync(CATALOG_EXAMPLE_PATH);
  const schema = fs.readJsonSync(CATALOG_SCHEMA_PATH);
  const ajv2020 = new Ajv2020({ allErrors: true, strict: false });
  const compiled = ajv2020.compile(schema);
  const validCatalog = compiled(catalog);
  if (!validCatalog) {
    const detalle = (compiled.errors || []).map((err) => `${err.instancePath || '(raíz)' } ${err.message}`).join('; ');
    fail(`workspace-catalog: "${CATALOG_EXAMPLE_PATH}" no cumple el schema "${CATALOG_SCHEMA_PATH}". ${detalle}.`);
  } else {
    ok(`workspace-catalog: "${path.relative(ROOT, CATALOG_EXAMPLE_PATH)}" válido contra su schema, ${catalog.repos.length} repos.`);
  }
} catch (err) {
  fail(`workspace-catalog: no se pudo leer "${CATALOG_EXAMPLE_PATH}" o su schema "${CATALOG_SCHEMA_PATH}": ${err.message}.`);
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
