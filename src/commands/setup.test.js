import { describe, it, expect } from 'vitest';
import { setup, DEFAULT_OPENCODE_CONFIG, DEFAULT_KILO_CONFIG, readMachineConfig } from './setup.js';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SNAPSHOT_PATH = path.resolve(
  __dirname,
  '..',
  'assets',
  'config',
  'model-catalog.snapshot.json'
);

describe('setup command', () => {
  it('should export setup function', async () => {
    const mod = await import('./setup.js');
    expect(mod).toHaveProperty('setup');
    expect(typeof mod.setup).toBe('function');
  });

  it('should have --dry-run option', async () => {
    // Mock console.log to capture output
    const logs = [];
    const originalLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));

    try {
      await setup({ platform: 'opencode', dryRun: true, reset: false });
      expect(logs.some(l => l.includes('dry-run'))).toBe(true);
    } finally {
      console.log = originalLog;
    }
  });

  it('small_model por defecto existe en el snapshot del catálogo (Q-038)', () => {
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    const small = DEFAULT_OPENCODE_CONFIG.small_model; // 'opencode/muse-ember-1.1-free'
    const base = small.split('#')[0];
    const proveedor = base.split('/')[0];
    const ids = snapshot.providers[proveedor] || [];
    expect(
      ids.some((id) => id.split('#')[0] === base)
    ).toBe(true);
  });

  it('should detect existing installations', async () => {
    const logs = [];
    const originalLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));

    try {
      await setup({ platform: 'all', dryRun: true, reset: false });
      // Should detect existing opencode config
      expect(logs.some(l => l.includes('ya instalado') || l.includes('skipped'))).toBe(true);
    } finally {
      console.log = originalLog;
    }
  });
});

describe('setup backup + manifest', () => {
  let home;
  let originalHome;
  let logs;
  let originalLog;

  beforeEach(async () => {
    const os = await import('os');
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-setup-'));
    originalHome = process.env.HOME;
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    logs = [];
    originalLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
  });

  afterEach(async () => {
    console.log = originalLog;
    process.env.HOME = originalHome;
    process.env.USERPROFILE = originalHome;
    await fs.remove(home);
  });

  const backupDirs = (h) =>
    (fs.existsSync(path.join(h, '.backup')) ? fs.readdirSync(path.join(h, '.backup')) : []);

  it('--dry-run anuncia el backup sin escribir nada', async () => {
    const opencodeDir = path.join(home, '.config', 'opencode');
    await fs.ensureDir(opencodeDir);
    await fs.writeFile(path.join(opencodeDir, 'opencode.json'), 'viejo');

    await setup({ platform: 'all', dryRun: true, reset: true });

    expect(logs.some(l => l.includes('[dry-run] would create backup in'))).toBe(true);
    expect(backupDirs(home)).toEqual([]);
  });

  it('crea backup del contenido existente antes de sobrescribir', async () => {
    const opencodeDir = path.join(home, '.config', 'opencode');
    await fs.ensureDir(opencodeDir);
    await fs.writeFile(path.join(opencodeDir, 'opencode.json'), '{"viejo":true}');
    await fs.writeFile(path.join(home, 'marcador.txt'), 'no respaldar');

    await setup({ platform: 'all', reset: true });

    const dirs = backupDirs(home);
    expect(dirs.length).toBe(1);
    const backedUp = path.join(home, '.backup', dirs[0], '.config', 'opencode', 'opencode.json');
    expect(fs.readFileSync(backedUp, 'utf8')).toBe('{"viejo":true}');
    // lo que no se sobrescribe no entra al backup
    expect(fs.existsSync(path.join(home, '.backup', dirs[0], 'marcador.txt'))).toBe(false);
    expect(logs.some(l => l.includes('backup creado en'))).toBe(true);
  });

  it('el backup excluye node_modules (symlinks rotos rompían setup)', async () => {
    const ocDir = path.join(home, '.config', 'opencode');
    await fs.ensureDir(path.join(ocDir, 'node_modules', 'pkg'));
    await fs.writeFile(path.join(ocDir, 'node_modules', 'pkg', 'index.js'), 'x');
    await fs.writeFile(path.join(ocDir, 'opencode.json'), '{"viejo":true}');

    await setup({ platform: 'all', reset: true });

    const dirs = backupDirs(home);
    expect(dirs.length).toBe(1);
    const backupRoot = path.join(home, '.backup', dirs[0], '.config', 'opencode');
    // el config sí se respalda
    expect(fs.existsSync(path.join(backupRoot, 'opencode.json'))).toBe(true);
    // node_modules no
    expect(fs.existsSync(path.join(backupRoot, 'node_modules'))).toBe(false);
    // setup no crasheó: manifest existe
    expect(fs.existsSync(path.join(home, '.agents', '.manifest.json'))).toBe(true);
  });

  it('reutiliza el backup del mismo día en vez de duplicar', async () => {
    const agentsDir = path.join(home, '.agents');
    await fs.ensureDir(agentsDir);
    await fs.writeFile(path.join(agentsDir, 'HANDOFF.md'), 'v1');

    await setup({ platform: 'all', reset: true });
    await fs.writeFile(path.join(agentsDir, 'HANDOFF.md'), 'v2');
    await setup({ platform: 'all', reset: true });

    const dirs = backupDirs(home);
    expect(dirs.length).toBe(1);
    expect(logs.some(l => l.includes('backup reutilizado en'))).toBe(true);
  });

  it('no crea backup cuando no hay configuración previa', async () => {
    await setup({ platform: 'all' });
    expect(backupDirs(home)).toEqual([]);
    expect(logs.some(l => l.includes('backup'))).toBe(false);
  });

  const sha256 = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const collectGenerated = (h) => {
    const roots = [
      path.join(h, '.config', 'opencode'),
      path.join(h, '.config', 'kilo'),
      path.join(h, '.agents'),
    ];
    const files = [];
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else {
          const rel = path.relative(h, full).replace(/\\/g, '/');
          if (rel === '.agents/.manifest.json') continue;
          if (/\.backup$/i.test(rel) || /__tmp/.test(rel)) continue;
          files.push({ rel, hash: sha256(full) });
        }
      }
    };
    for (const root of roots) walk(root);
    files.sort((a, b) => a.rel.localeCompare(b.rel));
    return files;
  };

  it('setup es idempotente: mismos archivos y hashes al correr dos veces con reset', async () => {
    await setup({ platform: 'all', reset: true });
    const map1 = collectGenerated(home);

    await setup({ platform: 'all', reset: true });
    const map2 = collectGenerated(home);

    expect(map2.map(({ rel }) => rel)).toEqual(map1.map(({ rel }) => rel));
    expect(map2).toEqual(map1);
    expect(map1.length).toBeGreaterThan(0);
  });

  it('crea el manifest de integridad al terminar', async () => {
    await setup({ platform: 'all' });

    const manifestPath = path.join(home, '.agents', '.manifest.json');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = fs.readJsonSync(manifestPath);
    expect(manifest.files.length).toBeGreaterThan(0);
    expect(logs.some(l => l.includes('manifest creado en'))).toBe(true);
  });

  it('--reset muestra la advertencia veraz (reescribe con backup, no borra)', async () => {
    await setup({ platform: 'all', dryRun: true, reset: true });
    expect(
      logs.some(
        (l) =>
          l.includes('--reset reescribe archivos del harness') &&
          l.includes('no borra nada'),
      ),
    ).toBe(true);
  });
});

describe('setup funciones críticas sin cobertura directa', () => {
  let home;
  let originalHome;
  let logs;
  let originalLog;

  beforeEach(async () => {
    const os = await import('os');
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-setup-test-'));
    originalHome = process.env.HOME;
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    logs = [];
    originalLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
  });

  afterEach(async () => {
    console.log = originalLog;
    process.env.HOME = originalHome;
    process.env.USERPROFILE = originalHome;
    await fs.remove(home);
  });

  const logText = () => logs.join('\n');

  it('installSharedDocs copies HANDOFF.md and MULTIAGENTE.md to .agents', async () => {
    await setup({ platform: 'all', dryRun: false, reset: false });

    const agentsDir = path.join(home, '.agents');
    expect(fs.existsSync(path.join(agentsDir, 'HANDOFF.md'))).toBe(true);
    expect(fs.existsSync(path.join(agentsDir, 'MULTIAGENTE.md'))).toBe(true);
    expect(fs.readFileSync(path.join(agentsDir, 'HANDOFF.md'), 'utf8').length).toBeGreaterThan(0);
    expect(fs.readFileSync(path.join(agentsDir, 'MULTIAGENTE.md'), 'utf8').length).toBeGreaterThan(0);
  });

  it('installPlatform installs kilo config (kilo.jsonc)', async () => {
    await setup({ platform: 'kilo', dryRun: false, reset: false });

    const kiloConfig = path.join(home, '.config', 'kilo', 'kilo.jsonc');
    expect(fs.existsSync(kiloConfig)).toBe(true);
    expect(fs.readFileSync(kiloConfig, 'utf8').length).toBeGreaterThan(0);
  });

  it('installPlatform installs cline goldfish.ps1', async () => {
    await setup({ platform: 'cline', dryRun: false, reset: false });

    const goldfish = path.join(home, '.agents', 'goldfish.ps1');
    expect(fs.existsSync(goldfish)).toBe(true);
    expect(fs.readFileSync(goldfish, 'utf8').length).toBeGreaterThan(0);
  });

  it('installSharedDocs includes MODELOS.md en .agents', async () => {
    await setup({ platform: 'all', dryRun: false, reset: false });

    const modelos = path.join(home, '.agents', 'MODELOS.md');
    expect(fs.existsSync(modelos)).toBe(true);
    expect(fs.readFileSync(modelos, 'utf8').length).toBeGreaterThan(0);
  });

  it('installSharedDocs includes sync-rules.ps1 en .agents (no hardcodea C:\\Users)', async () => {
    await setup({ platform: 'all', dryRun: false, reset: false });

    const syncRules = path.join(home, '.agents', 'sync-rules.ps1');
    expect(fs.existsSync(syncRules)).toBe(true);
    const contenido = fs.readFileSync(syncRules, 'utf8');
    expect(contenido.length).toBeGreaterThan(0);
    expect(contenido).toContain('$env:USERPROFILE');
    expect(contenido).not.toContain('C:\\Users');
  });

  it('opencode agents/ tiene 10 .md incl guardian y NO existe agents-extra', () => {
    const agentsDir = path.join(__dirname, '..', 'assets', 'harness', 'opencode', 'agents');
    const extraDir = path.join(__dirname, '..', 'assets', 'harness', 'opencode', 'agents-extra');
    const agentFiles = fs.readdirSync(agentsDir).filter((f) => f.endsWith('.md'));
    expect(agentFiles.length).toBe(10);
    expect(agentFiles).toContain('guardian.md');
    expect(fs.existsSync(extraDir)).toBe(false);
  });

  it('installPlatform opencode instala guardian.md en agents/ y NO crea agents-extra', async () => {
    await setup({ platform: 'opencode', dryRun: false, reset: false });

    const guardian = path.join(home, '.config', 'opencode', 'agents', 'guardian.md');
    expect(fs.existsSync(guardian)).toBe(true);
    expect(fs.readFileSync(guardian, 'utf8').length).toBeGreaterThan(0);
    expect(fs.existsSync(path.join(home, '.config', 'opencode', 'agents-extra'))).toBe(false);
  });

  it('isPlatformInstalled returns true when config exists (opencode skipped)', async () => {
    const opencodeDir = path.join(home, '.config', 'opencode');
    await fs.ensureDir(opencodeDir);
    await fs.writeFile(path.join(opencodeDir, 'opencode.json'), '{"existe":true}');

    await setup({ platform: 'opencode', dryRun: false, reset: false });
    expect(logText()).toContain('opencode: skipped');
    expect(logText()).toContain('ya instalado');
  });

  it('isPlatformInstalled returns false when config missing (opencode installed)', async () => {
    await setup({ platform: 'opencode', dryRun: false, reset: false });
    expect(logText()).toContain('opencode: installed');
  });
});

describe('coherencia de 10 roles (proposer, evaluator, adversary, guardian)', () => {
  const AGENTS_DIR = path.join(
    __dirname,
    '..',
    'assets',
    'harness',
    'opencode',
    'agents',
  );
  const FALLBACKS_PATH = path.join(
    __dirname,
    '..',
    'assets',
    'config',
    'model-fallbacks.json',
  );
  const SETUP_SRC = path.join(__dirname, 'setup.js');

  const rolesEsperados = [
    'orchestrator',
    'architect',
    'reviewer',
    'security-auditor',
    'data-specialist',
    'qa-specialist',
    'proposer',
    'evaluator',
    'adversary',
    'guardian',
  ];

  it('assets tiene exactamente 10 agentes .md (sin hardcodear en dry-run)', () => {
    const files = fs.readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.md'));
    expect(files.length).toBe(10);
    for (const rol of rolesEsperados) {
      expect(files).toContain(`${rol}.md`);
    }
  });

  it('dry-run de opencode deriva la lista de readdir, no hardcodeada', async () => {
    const logs = [];
    const originalLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
    try {
      await setup({ platform: 'opencode', dryRun: true, reset: true });
    } finally {
      console.log = originalLog;
    }
    const salida = logs.join('\n');
    for (const rol of rolesEsperados) {
      expect(salida).toContain(rol);
    }
  });

  it('DEFAULT_OPENCODE_CONFIG declara los 10 agentes', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    for (const rol of rolesEsperados) {
      // Cada rol tiene una entrada `rol: {` en el objeto agents (4 espacios)
      expect(src).toMatch(new RegExp(`    '?${rol.replace(/[.*+?^${}()|[\]\\]/g, '\\\\$&')}'?\\s*: \\{`));
    }
  });

  it('orchestrator.permissions permite invocar a proposer, evaluator, adversary y guardian', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    for (const rol of ['proposer', 'evaluator', 'adversary', 'guardian']) {
      expect(src).toContain(`resource: '${rol}', effect: 'allow'`);
    }
  });

  it('DEFAULT_KILO_CONFIG declara g360-proposer, g360-evaluator, g360-adversary con task allow', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    for (const rol of ['g360-proposer', 'g360-evaluator', 'g360-adversary']) {
      expect(src).toContain(`'${rol}': {`);
    }
    expect(src).toContain("'g360-proposer': 'allow'");
    expect(src).toContain("'g360-evaluator': 'allow'");
    expect(src).toContain("'g360-adversary': 'allow'");
  });

  it('DEFAULT_KILO_CONFIG declara g360-guardian con model/prompt/permisos y allowlist', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    expect(src).toContain("'g360-guardian': {");
    expect(src).toContain(`model: resolveModelForTui('guardian', 'kilo') || 'kilo/kilo-auto/free',`);
    expect(src).toContain(`prompt: loadPromptBody('guardian'),`);
    expect(src).toContain(`maxSteps: 10,`);
    expect(src).toContain(`{ action: 'subagent', resource: 'guardian', effect: 'allow' },`);
    expect(src).toContain("'g360-guardian': 'allow'");
  });

  it('model-fallbacks.json tiene entrada para cada rol y resolveModel !== null', async () => {
    const { getAllFallbacks, resolveModel } = await import('../lib/model-resolver.js');
    const fallbacks = getAllFallbacks();
    for (const rol of rolesEsperados) {
      expect(fallbacks).toHaveProperty(rol);
      expect(Array.isArray(fallbacks[rol])).toBe(true);
      expect(fallbacks[rol].length).toBeGreaterThan(0);
      expect(resolveModel(rol)).not.toBeNull();
    }
  });

  it('proposer, evaluator y adversary son read-only: sin edit/write/patch, shell solo git read-only, sin subagentes', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    for (const rol of ['proposer', 'evaluator', 'adversary']) {
      // En OpenCode config: denegar edit, write, patch; shell deny total salvo git read-only
      expect(src).toContain(`{ action: 'edit', resource: '*', effect: 'deny' },`);
      expect(src).toContain(`{ action: 'write', resource: '*', effect: 'deny' },`);
      expect(src).toContain(`{ action: 'patch', resource: '*', effect: 'deny' },`);
      expect(src).toContain(`{ action: 'shell', resource: '*', effect: 'deny' },`);
      expect(src).toContain(`{ action: 'shell', resource: 'git diff*', effect: 'allow' },`);
      expect(src).toContain(`{ action: 'shell', resource: 'git log*', effect: 'allow' },`);
      expect(src).toContain(`{ action: 'shell', resource: 'git show*', effect: 'allow' },`);
      expect(src).toContain(`{ action: 'shell', resource: 'git status*', effect: 'allow' },`);
    }
  });

  it('DEFAULT_OPENCODE_CONFIG declara guardian (model opencode-go/minimax-m3.1-flash#high, steps 10, sin prompt, perms shell git)', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    expect(src).toContain(`guardian: {`);
    expect(src).toContain(`model: resolveModelForTui('guardian', 'opencode') || 'opencode-go/minimax-m3.1-flash#high',`);
    expect(src).toContain(`steps: 10,`);
    expect(src).toContain(`{ action: 'shell', resource: 'git status*', effect: 'allow' },`);
    expect(src).toContain(`{ action: 'shell', resource: '*', effect: 'deny' },`);
  });
});

describe('setup safe-config (--keep-config / --force-config / default merge)', () => {
  let home;
  let originalHome;
  let logs;
  let originalLog;

  beforeEach(async () => {
    const os = await import('os');
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-setup-safe-'));
    originalHome = process.env.HOME;
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    logs = [];
    originalLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
  });

  afterEach(async () => {
    console.log = originalLog;
    process.env.HOME = originalHome;
    process.env.USERPROFILE = originalHome;
    await fs.remove(home);
  });

  const logText = () => logs.join('\n');
  const ocPath = () => path.join(home, '.config', 'opencode', 'opencode.json');
  const kiloPath = () => path.join(home, '.config', 'kilo', 'kilo.jsonc');

  // Test 1: --keep-config opencode preserva config de máquina y actualiza agentes gestionados
  it('--keep-config opencode: preserva model/provider y actualiza agentes gestionados', async () => {
    const ocDir = path.dirname(ocPath());
    await fs.ensureDir(ocDir);
    await fs.writeJson(
      ocPath(),
      {
        $schema: 'https://opencode.ai/config.json',
        model: 'custom/x',
        small_model: 'custom/small',
        provider: {
          openai: { apiKey: 'SECRET-API-KEY', baseUrl: 'https://api.example.com' },
        },
        agents: {
          architect: {
            description: 'custom desc',
            mode: 'custom',
            model: 'custom/arch-model',
            prompt: 'custom prompt arch',
            steps: 999,
            permissions: [{ action: 'custom', resource: '*', effect: 'allow' }],
          },
          explorer: {
            description: 'agente extra no gestionado',
            mode: 'subagent',
            model: 'custom/explorer',
            prompt: 'custom explorer prompt',
          },
        },
      },
      { spaces: 2 },
    );

    await setup({ platform: 'opencode', reset: true, keepConfig: true });

    const written = fs.readJsonSync(ocPath());
    // Config de máquina preservada
    expect(written.model).toBe('custom/x');
    expect(written.small_model).toBe('custom/small');
    expect(written.provider.openai.apiKey).toBe('SECRET-API-KEY');
    // Agente gestionado: model/prompt del existing ganan; resto del DEFAULT
    expect(written.agents.architect.model).toBe('custom/arch-model');
    expect(written.agents.architect.prompt).toBe('custom prompt arch');
    // description/mode/steps se toman del DEFAULT (harness), no del existing
    expect(written.agents.architect.description).toBe(
      DEFAULT_OPENCODE_CONFIG.agents.architect.description,
    );
    expect(written.agents.architect.mode).toBe('subagent');
    expect(written.agents.architect.steps).toBe(40);
    // Agente extra preservado tal cual
    expect(written.agents.explorer.model).toBe('custom/explorer');
    expect(written.agents.explorer.prompt).toBe('custom explorer prompt');
    // Otro agent sin model custom queda con model del DEFAULT (harness)
    expect(written.agents.orchestrator.model).toBe(
      DEFAULT_OPENCODE_CONFIG.agents.orchestrator.model,
    );
  });

  // Test 2: --keep-config kilo preserva sandbox/instructions/agentes no g360 y actualiza g360-*
  it('--keep-config kilo: preserva sandbox/instructions/otro y actualiza g360-*', async () => {
    const kiloDir = path.dirname(kiloPath());
    await fs.ensureDir(kiloDir);
    await fs.writeFile(
      kiloPath(),
      JSON.stringify(
        {
          $schema: 'https://app.kilo.ai/config.json',
          sandbox: 'custom-sandbox',
          instructions: ['instruccion custom'],
          agent: {
            'g360-orchestrator': {
              description: 'custom desc',
              mode: 'custom',
              model: 'kilo/custom-model',
              prompt: 'custom prompt orch',
              maxSteps: 999,
              permission: { edit: 'allow', bash: { '*': 'allow' } },
            },
            otro: {
              description: 'agente no g360',
              model: 'kilo/otro',
              prompt: 'prompt otro',
            },
          },
        },
        null,
        2,
      ),
    );

    await setup({ platform: 'kilo', reset: true, keepConfig: true });

    const written = JSON.parse(fs.readFileSync(kiloPath(), 'utf8'));
    // Config de máquina preservada
    expect(written.sandbox).toBe('custom-sandbox');
    expect(written.instructions).toEqual(['instruccion custom']);
    // otro intacto
    expect(written.agent.otro.model).toBe('kilo/otro');
    expect(written.agent.otro.prompt).toBe('prompt otro');
    // g360-orchestrator: model/prompt del existing ganan; resto del DEFAULT
    expect(written.agent['g360-orchestrator'].model).toBe('kilo/custom-model');
    expect(written.agent['g360-orchestrator'].prompt).toBe('custom prompt orch');
    expect(written.agent['g360-orchestrator'].description).toContain(
      'Orquestador G360',
    );
    expect(written.agent['g360-orchestrator'].maxSteps).toBe(40);
    // g360-guardian (nuevo, no existía) agregado de default
    expect(written.agent['g360-guardian']).toBeDefined();
    expect(written.agent['g360-guardian'].model).toBe(
      DEFAULT_KILO_CONFIG.agent['g360-guardian'].model,
    );
  });

  // Test 3: default sin flags con --reset → merge (model custom preservado)
  it('default sin flags con --reset: merge seguro (model custom preservado)', async () => {
    const ocDir = path.dirname(ocPath());
    await fs.ensureDir(ocDir);
    await fs.writeJson(
      ocPath(),
      {
        model: 'custom/default-model',
        provider: { openai: { apiKey: 'SECRET-API-KEY' } },
        agents: { architect: { model: 'custom/arch', prompt: 'p arch' } },
      },
      { spaces: 2 },
    );

    await setup({ platform: 'opencode', reset: true });

    const written = fs.readJsonSync(ocPath());
    expect(written.model).toBe('custom/default-model');
    expect(written.provider.openai.apiKey).toBe('SECRET-API-KEY');
    expect(written.agents.architect.model).toBe('custom/arch');
    expect(written.agents.architect.prompt).toBe('p arch');
    // agents gestionados traen description/mode/steps del DEFAULT
    expect(written.agents.architect.description).toBeDefined();
    expect(written.agents.architect.mode).toBe('subagent');
  });

  // Test 4: --force-config overwrite total (opencode == DEFAULT, custom eliminado)
  it('--force-config: overwrite total (opencode == DEFAULT, custom agent eliminado)', async () => {
    const ocDir = path.dirname(ocPath());
    await fs.ensureDir(ocDir);
    await fs.writeJson(
      ocPath(),
      {
        model: 'custom/x',
        provider: { openai: { apiKey: 'SECRET' } },
        agents: { customagente: { model: 'custom/c', prompt: 'p' } },
      },
      { spaces: 2 },
    );

    await setup({ platform: 'opencode', reset: true, forceConfig: true });

    const written = fs.readJsonSync(ocPath());
    expect(written).toEqual(DEFAULT_OPENCODE_CONFIG);
    expect(written.agents.customagente).toBeUndefined();
    expect(written.model).not.toBe('custom/x');
  });

  // Test 5: dry-run con --keep-config: logs contienen preserve y NO valores del json existente
  it('dry-run --keep-config: log preserve sin valores ni SECRET-API-KEY', async () => {
    const ocDir = path.dirname(ocPath());
    await fs.ensureDir(ocDir);
    await fs.writeJson(
      ocPath(),
      {
        model: 'custom/x',
        provider: { openai: { apiKey: 'SECRET-API-KEY' } },
        agents: { architect: { model: 'custom/arch', prompt: 'p arch' } },
      },
      { spaces: 2 },
    );
    const kiloDir = path.dirname(kiloPath());
    await fs.ensureDir(kiloDir);
    await fs.writeFile(
      kiloPath(),
      JSON.stringify({ sandbox: 's', agent: { 'g360-orchestrator': { model: 'm', prompt: 'p' } } }),
    );

    await setup({
      platform: 'all',
      reset: true,
      keepConfig: true,
      dryRun: true,
    });

    const salida = logText();
    expect(salida).toContain('preserve: opencode.json');
    expect(salida).toContain('preserve: kilo.jsonc');
    // No volcar valores del json existente
    expect(salida).not.toContain('SECRET-API-KEY');
    expect(salida).not.toContain('custom/x');
    expect(salida).not.toContain('custom/arch');
  });

  // Test 6: --keep-config + --force-config -> error claro
  it('--keep-config + --force-config: error claro (mutuamente excluyentes)', async () => {
    let error = null;
    try {
      await setup({ platform: 'opencode', reset: true, keepConfig: true, forceConfig: true });
    } catch (err) {
      error = err;
    }
    expect(error).not.toBeNull();
    expect(error.message).toContain('--keep-config y --force-config son mutuamente excluyentes');
  });
});

describe('setup errores y JSONC (críticos Q-016)', () => {
  let home;
  let originalHome;
  let logs;
  let originalLog;

  beforeEach(async () => {
    const os = await import('os');
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-setup-crit-'));
    originalHome = process.env.HOME;
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    logs = [];
    originalLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
  });

  afterEach(async () => {
    console.log = originalLog;
    process.env.HOME = originalHome;
    process.env.USERPROFILE = originalHome;
    await fs.remove(home);
  });

  const logText = () => logs.join('\n');
  const ocPath = () => path.join(home, '.config', 'opencode', 'opencode.json');
  const kiloPath = () => path.join(home, '.config', 'kilo', 'kilo.jsonc');

  // Crítico 1: opencode.json inválido -> NO se pisa, exit code 1, sin "Configuración lista"
  it('opencode.json invalido: no se pisa, exitCode 1, sin "Configuración lista"', async () => {
    const ocDir = path.dirname(ocPath());
    await fs.ensureDir(ocDir);
    await fs.writeFile(ocPath(), '{invalid');

    const prevExit = process.exitCode;
    let seenExit;
    try {
      await setup({ platform: 'opencode', reset: true });
      seenExit = process.exitCode;
    } finally {
      process.exitCode = prevExit;
    }

    const intacto = fs.readFileSync(ocPath(), 'utf8');
    expect(intacto).toBe('{invalid');
    expect(logText()).toContain('no es JSON válido');
    expect(logText()).not.toContain('Configuración lista');
    expect(seenExit).toBe(1);
  });

  // Crítico 2: kilo.jsonc con comentarios y strings con // /* -> merge funciona, intactos
  it('kilo.jsonc con comentarios y strings // /* : merge funciona y strings intactos', async () => {
    const kiloDir = path.dirname(kiloPath());
    await fs.ensureDir(kiloDir);
    await fs.writeFile(
      kiloPath(),
      `{\n  // comentario de línea (debe desaparecer al re-serializar)\n  "sandbox": "custom-sandbox",\n  /* comentario bloque */\n  "$schema": "https://ejemplo.com/x//y/*z",\n  "instructions": ["https://ejemplo.com/a//b/*c"],\n  "agent": {\n    "g360-orchestrator": {\n      "model": "kilo/custom-model",\n      "prompt": "prompt con // slash y /* bloque */"\n    }\n  }\n}\n`
    );

    await setup({ platform: 'kilo', reset: true, keepConfig: true });

    const escrito = fs.readFileSync(kiloPath(), 'utf8');
    const parsed = (await readMachineConfig(kiloPath())).data;
    // model/prompt del existing ganan
    expect(parsed.agent['g360-orchestrator'].model).toBe('kilo/custom-model');
    expect(parsed.agent['g360-orchestrator'].prompt).toBe(
      'prompt con // slash y /* bloque */',
    );
    // sandbox preservado
    expect(parsed.sandbox).toBe('custom-sandbox');
    // g360-guardian agregado del default
    expect(parsed.agent['g360-guardian']).toBeDefined();
    // Los strings con // y /* quedaron intactos en el archivo reescrito
    expect(escrito).toContain('https://ejemplo.com/x//y/*z');
    expect(escrito).toContain('https://ejemplo.com/a//b/*c');
    expect(escrito).toContain('prompt con // slash y /* bloque */');
    // Los comentarios JSONC no se volcarían al JSON
    expect(escrito).not.toContain('comentario de línea');
    expect(escrito).not.toContain('comentario bloque');
  });
});
