import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import crypto from 'crypto';

const ROOT = path.resolve(__dirname, '..');

// Archivos y carpetas que el script de validación lee del ROOT y que deben
// existir en la copia temporal para que `--root <tmp>` pase entero.
const FILES_TO_COPY = [
  'package.json',
  'opencode-config.json',
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
  'G360-CLI-SKILL.md',
  'AGENTS-UIUX.md',
  'FLET-NAMING-CONVENTIONS.md',
  'FLET-DESKTOP-FEEDBACK.md',
];
const DIRS_TO_COPY = ['src', 'py'];

describe('scripts/validate-assets', () => {
  let tmpRoot;
  let fallbacksTmpPath;
  let originalFallbacksPath;

  beforeEach(() => {
    // Cada test construye su propia copia temporal. Las mutaciones se hacen
    // SOLO sobre la copia; el asset real nunca se toca.
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-assets-test-'));

    // Archivos sueltos declarados en `files` que el script lee del ROOT.
    for (const f of FILES_TO_COPY) {
      fs.copySync(path.join(ROOT, f), path.join(tmpRoot, f));
    }

    // Carpetas que `files` solo verifica que existan (pueden estar vacías).
    fs.ensureDirSync(path.join(tmpRoot, 'src'));
    fs.ensureDirSync(path.join(tmpRoot, 'py'));

    // Assets de configuración y schemas que el script lee del ROOT (-> tmp).
    fs.copySync(path.join(ROOT, 'src/assets/config/g360-skills.json'), path.join(tmpRoot, 'src/assets/config/g360-skills.json'));
    fs.copySync(path.join(ROOT, 'src/assets/config/model-equivalences.json'), path.join(tmpRoot, 'src/assets/config/model-equivalences.json'));
    fs.copySync(path.join(ROOT, 'src/assets/config/model-catalog.snapshot.json'), path.join(tmpRoot, 'src/assets/config/model-catalog.snapshot.json'));
    fs.copySync(path.join(ROOT, 'src/schemas/model-fallbacks-schema.json'), path.join(tmpRoot, 'src/schemas/model-fallbacks-schema.json'));
    fs.copySync(path.join(ROOT, 'src/schemas/model-equivalences-schema.json'), path.join(tmpRoot, 'src/schemas/model-equivalences-schema.json'));
    fs.copySync(path.join(ROOT, 'src/schemas/contract.schema.json'), path.join(tmpRoot, 'src/schemas/contract.schema.json'));

    // Assets de signature (manifest + 3 archivos) para el gate signature-assets.
    fs.copySync(path.join(ROOT, 'src/assets/signature/manifest.json'), path.join(tmpRoot, 'src/assets/signature/manifest.json'));
    fs.copySync(path.join(ROOT, 'src/assets/signature/index.js'), path.join(tmpRoot, 'src/assets/signature/index.js'));
    fs.copySync(path.join(ROOT, 'src/assets/signature/g360_flet/g360_signature.py'), path.join(tmpRoot, 'src/assets/signature/g360_flet/g360_signature.py'));
    fs.copySync(path.join(ROOT, 'src/assets/signature/g360_flet/__init__.py'), path.join(tmpRoot, 'src/assets/signature/g360_flet/__init__.py'));

    const snippetsSrc = path.join(ROOT, 'src/assets/snippets/snippets.json');
    if (fs.existsSync(snippetsSrc)) {
      fs.copySync(snippetsSrc, path.join(tmpRoot, 'src/assets/snippets/snippets.json'));
    }

    // Assets de workspace (gate agregado en validate-assets.js).
    const workspaceAssets = [
      'AGENTS.md',
      'WORKTREES.md',
      'COLA.md',
      'README.md',
      'workspace.json',
      'templates/README_TEMPLATE.md',
    ];
    for (const rel of workspaceAssets) {
      fs.copySync(
        path.join(ROOT, 'src/assets/workspace', rel),
        path.join(tmpRoot, 'src/assets/workspace', rel)
      );
    }
    fs.copySync(
      path.join(ROOT, 'src/schemas/workspace-schema.json'),
      path.join(tmpRoot, 'src/schemas/workspace-schema.json')
    );
    fs.ensureDirSync(path.join(tmpRoot, 'src/assets/workspace/examples'));
    fs.copySync(
      path.join(ROOT, 'src/assets/workspace/examples/workspace.catalog.json'),
      path.join(tmpRoot, 'src/assets/workspace/examples/workspace.catalog.json')
    );
    fs.copySync(
      path.join(ROOT, 'src/schemas/workspace-catalog-schema.json'),
      path.join(tmpRoot, 'src/schemas/workspace-catalog-schema.json')
    );

    fallbacksTmpPath = path.join(tmpRoot, 'src/assets/config/model-fallbacks.json');
    // Copia del model-fallbacks (el que se muta por test).
    fs.copySync(path.join(ROOT, 'src/assets/config/model-fallbacks.json'), fallbacksTmpPath);

    // Copia harness-pin.json para el gate de cardinalidad de prompt-bodies.
    fs.copySync(
      path.join(ROOT, 'src/assets/config/harness-pin.json'),
      path.join(tmpRoot, 'src/assets/config/harness-pin.json')
    );

    // Gate 4 lee MODELOS.md bajo --root; sin esta copia lanza ENOENT en tmpRoot.
    fs.copySync(
      path.join(ROOT, 'src/assets/harness/shared/MODELOS.md'),
      path.join(tmpRoot, 'src/assets/harness/shared/MODELOS.md')
    );

    // Copia los bodies de prompt para que checkRepoHarness(tmpRoot) pase
    // (gate prompt-bodies root-aware).
    fs.ensureDirSync(path.join(tmpRoot, 'src/assets/contract/prompts'));
    const promptBodiesSrc = path.join(ROOT, 'src/assets/contract/prompts');
    for (const f of fs.readdirSync(promptBodiesSrc)) {
      fs.copySync(
        path.join(promptBodiesSrc, f),
        path.join(tmpRoot, 'src/assets/contract/prompts', f)
      );
    }

    // checkRepoHarness también valida shared/ y opencode/agents bajo --root.
    fs.copySync(
      path.join(ROOT, 'src/assets/harness/shared'),
      path.join(tmpRoot, 'src/assets/harness/shared'),
    );
    fs.copySync(
      path.join(ROOT, 'src/assets/harness/opencode/agents'),
      path.join(tmpRoot, 'src/assets/harness/opencode/agents'),
    );

    originalFallbacksPath = path.join(ROOT, 'src/assets/config/model-fallbacks.json');
  });

  afterEach(() => {
    fs.removeSync(tmpRoot);
  });

  function runValidate(tmpRootArg) {
    return new Promise((resolve) => {
      const args = [path.join(ROOT, 'scripts/validate-assets.js')];
      if (tmpRootArg) args.push('--root', tmpRootArg);
      const child = spawn('node', args, {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d.toString()));
      child.stderr.on('data', (d) => (err += d.toString()));
      child.on('close', (code) => resolve({ code, out, err }));
    });
  }

  it('sale con exit 0 cuando el JSON de fallbacks es válido', async () => {
    const { code, out } = await runValidate(tmpRoot);
    expect(code).toBe(0);
    expect(out).toContain('listo para publicar');
    expect(out).toContain('model-catalog-snapshot');
    expect(out).toContain('1030 ids');
    expect(out).toContain('50 slots fallback');
  });

  it('sale con exit 1 cuando model-catalog-snapshot tiene id de fallback ausente en el snapshot', async () => {
    const snapshotPath = path.join(tmpRoot, 'src/assets/config/model-catalog.snapshot.json');
    const snapshot = fs.readJsonSync(snapshotPath);
    // quitar un id que SÍ se usa en fallbacks (primary de orchestrator)
    const proveedor = 'opencode-go';
    snapshot.providers[proveedor] = snapshot.providers[proveedor].filter((id) => id !== 'opencode-go/glm-5.3-flash');
    fs.writeJsonSync(snapshotPath, snapshot, { spaces: 2 });
    const { code, err } = await runValidate(tmpRoot);
    expect(code).toBe(1);
    expect(err).toContain('model-catalog-snapshot');
    expect(err).toContain('no existe en el snapshot');
  });

  it('sale con exit 1 cuando model-equivalences tiene mirror roto (canonical != fallback)', async () => {
    const equivalencesPath = path.join(tmpRoot, 'src/assets/config/model-equivalences.json');
    const equivalences = fs.readJsonSync(equivalencesPath);
    const rol = Object.keys(equivalences.roles)[0];
    equivalences.roles[rol].models[0].canonical = 'nada/nada-no-existe#x';
    fs.writeJsonSync(equivalencesPath, equivalences, { spaces: 2 });
    const { code, err } = await runValidate(tmpRoot);
    expect(code).toBe(1);
    expect(err).toContain('model-catalog-snapshot');
  });

  it('sale con exit 1 cuando model-fallbacks.json tiene version invalida', async () => {
    const invalido = { ...fs.readJsonSync(fallbacksTmpPath), version: 3 };
    fs.writeJsonSync(fallbacksTmpPath, invalido, { spaces: 2 });
    const { code, err } = await runValidate(tmpRoot);
    expect(code).toBe(1);
    expect(err).toContain('model-fallbacks-schema');
    expect(err).toContain('version');
  });

  it('sale con exit 1 cuando roles esta vacio (minProperties 1)', async () => {
    const invalido = { ...fs.readJsonSync(fallbacksTmpPath), roles: {} };
    fs.writeJsonSync(fallbacksTmpPath, invalido, { spaces: 2 });
    const { code, err } = await runValidate(tmpRoot);
    expect(code).toBe(1);
    expect(err).toContain('model-fallbacks-schema');
  });

  it('sale con exit 1 cuando un primary tiene whitespace', async () => {
    const invalido = JSON.parse(JSON.stringify(fs.readJsonSync(fallbacksTmpPath)));
    const rol = Object.keys(invalido.roles)[0];
    invalido.roles[rol].primary = 'modelo con espacio#x';
    fs.writeJsonSync(fallbacksTmpPath, invalido, { spaces: 2 });
    const { code, err } = await runValidate(tmpRoot);
    expect(code).toBe(1);
    expect(err).toContain('model-fallbacks-schema');
    expect(err).toContain('whitespace');
  });

  it('no modifica el asset real: version 2 y bytes idénticos antes/despues', async () => {
    const antes = fs.readFileSync(originalFallbacksPath);
    const { code, out } = await runValidate(tmpRoot);
    const despues = fs.readFileSync(originalFallbacksPath);
    expect(code).toBe(0);
    expect(out).toContain('listo para publicar');
    // El asset real debe seguir siendo version 2 y bit-a-bit igual.
    expect(crypto.createHash('sha256').update(despues).digest('hex')).toBe(
      crypto.createHash('sha256').update(antes).digest('hex')
    );
    const contenido = JSON.parse(despues.toString('utf8'));
    expect(contenido.version).toBe(2);
    expect(Object.keys(contenido.roles || {}).length).toBe(10);
  });

  it('sale con exit 1 cuando un hash de signature-assets no coincide', async () => {
    const manifestPath = path.join(tmpRoot, 'src/assets/signature/manifest.json');
    const manifest = fs.readJsonSync(manifestPath);
    const firstFile = Object.keys(manifest.files)[0];
    manifest.files[firstFile] = '0000000000000000000000000000000000000000000000000000000000000000';
    fs.writeJsonSync(manifestPath, manifest, { spaces: 2 });
    const { code, err } = await runValidate(tmpRoot);
    expect(code).toBe(1);
    expect(err).toContain('signature-assets');
  });

  it('sale con exit 1 cuando manifest.files esta vacio (files:{})', async () => {
    const manifestPath = path.join(tmpRoot, 'src/assets/signature/manifest.json');
    const manifest = fs.readJsonSync(manifestPath);
    manifest.files = {};
    fs.writeJsonSync(manifestPath, manifest, { spaces: 2 });
    const { code, err } = await runValidate(tmpRoot);
    expect(code).toBe(1);
    expect(err).toContain('signature-assets');
  });

  it('sale con exit 1 cuando falta un asset de workspace (ADV-011)', async () => {
    fs.removeSync(path.join(tmpRoot, 'src/assets/workspace', 'AGENTS.md'));
    const { code, err } = await runValidate(tmpRoot);
    expect(code).toBe(1);
    expect(err).toContain('workspace-assets');
    expect(err).toContain('AGENTS.md');
  });

  it('sale con exit 1 cuando workspace.json no cumple el schema (ADV-011)', async () => {
    const wsPath = path.join(tmpRoot, 'src/assets/workspace', 'workspace.json');
    const ws = fs.readJsonSync(wsPath);
    ws.version = 99; // invalido: version 99 fuera de enum [1,2]
    fs.writeJsonSync(wsPath, ws, { spaces: 2 });
    const { code, err } = await runValidate(tmpRoot);
    expect(code).toBe(1);
    expect(err).toContain('workspace-assets');
  });
});
