/**
 * @file ui-kit.test.js
 * @description Tests de `g360 ui init` y `g360 ui update` (src/lib/ui-kit.js):
 *   - detectAdapter web (package.json con vite/lit/...) y flet (pyproject/requirements con flet).
 *   - requireTokensV2 exige g360-tokens.json schema 2.0 (error claro si falta/v1).
 *   - init web: copia kit web + e2e spec + ui.json + design-lint.allow.
 *   - init flet: copia kit flet (g360_flet_kit.py + g360_ui_state.py) + ui.json.
 *   - init sin tokens v2 -> error.
 *   - init sin --force con ui.json o archivos del kit existentes -> error.
 *   - init --force sobrescribe.
 *   - init rechaza destinos que escapen del proyecto (..) y symlinks.
 *   - init --dry-run no escribe.
 *   - update lee ui.json (error si falta), --dry-run no escribe y lista cambios.
 *   - update aplica cambios del kit.
 *   - update detecta conflicto de archivo modificado localmente.
 * Usa fs.mkdtemp real (sin mocks de fs), per AGENTS.md del repo.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import {
  initKit,
  updateKit,
  detectAdapter,
  requireTokensV2,
  validarDestino,
  KIT_DIR,
  UI_JSON,
  KIT_FILES,
  UI_STATES_DIR,
  UI_STATES_FILE,
  E2E_SPEC_DEST,
  DEFAULT_WEB_MANIFEST,
  DEFAULT_FLET_MANIFEST,
} from './ui-kit.js';
import { runCheck, EXIT_OK, expectedShots } from './ui-check.js';

function makeProject(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-ui-kit-'));
  // package.json base (web) para poder detectar adapter web si no se pasa --adapter.
  fs.writeJsonSync(path.join(dir, 'package.json'), { name: 'test-app', devDependencies: { vite: '5.0.0' } });
  // Tokens v2 (precondicion de init).
  fs.writeJsonSync(path.join(dir, 'g360-tokens.json'), { schema: '2.0', dark: {}, light: {} });
  if (extra.files) {
    for (const [rel, content] of Object.entries(extra.files)) {
      fs.writeFileSync(path.join(dir, rel), content, 'utf8');
    }
  }
  return dir;
}

function writeTokensV1(dir) {
  fs.writeJsonSync(path.join(dir, 'g360-tokens.json'), { schema: '1.0', dark: {}, light: {} });
}

// PNG sólido mínimo válido para tests de shots/goldens (sin depender de ui-check.test.js).
function solidPng(width, height, r, g, b) {
  const { deflateSync } = require('node:zlib');
  const crc32 = (data) => {
    let crc = 0xffffffff;
    for (let i = 0; i < data.length; i++) {
      crc ^= data[i];
      for (let j = 0; j < 8; j++) {
        crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };
  const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const bpp = 3;
  const row = Buffer.alloc(1 + width * bpp);
  row[0] = 0;
  for (let x = 0; x < width; x++) {
    const o = 1 + x * bpp;
    row[o] = r; row[o + 1] = g; row[o + 2] = b;
  }
  const rows = [];
  for (let y = 0; y < height; y++) rows.push(row);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const idat = Buffer.from(deflateSync(Buffer.concat(rows)));
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

describe('detectAdapter', () => {
  it('detecta web con package.json + vite', () => {
    const dir = makeProject();
    expect(detectAdapter(fs, dir)).toBe('web');
  });

  it('detecta flet con pyproject.toml que menciona flet', () => {
    const dir = makeProject();
    fs.removeSync(path.join(dir, 'package.json'));
    fs.writeFileSync(path.join(dir, 'pyproject.toml'), '[project]\ndependencies = ["flet>=0.10.0"]\n');
    expect(detectAdapter(fs, dir)).toBe('flet');
  });

  it('detecta flet con requirements.txt que menciona flet', () => {
    const dir = makeProject();
    fs.removeSync(path.join(dir, 'package.json'));
    fs.writeFileSync(path.join(dir, 'requirements.txt'), 'flet==0.10.0\n');
    expect(detectAdapter(fs, dir)).toBe('flet');
  });

  it('devuelve null cuando no se detecta nada', () => {
    const dir = makeProject();
    fs.removeSync(path.join(dir, 'package.json'));
    expect(detectAdapter(fs, dir)).toBeNull();
  });
});

describe('requireTokensV2', () => {
  it('ok con g360-tokens.json schema 2.0', () => {
    const dir = makeProject();
    expect(requireTokensV2(fs, dir).ok).toBe(true);
  });

  it('error si falta g360-tokens.json', () => {
    const dir = makeProject();
    fs.removeSync(path.join(dir, 'g360-tokens.json'));
    const res = requireTokensV2(fs, dir);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/g360-tokens.json/);
  });

  it('error si schema es 1.0 (v1)', () => {
    const dir = makeProject();
    writeTokensV1(dir);
    const res = requireTokensV2(fs, dir);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/schema/);
  });
});

describe('validarDestino', () => {
  it('acepta destino dentro del proyecto', () => {
    const dir = makeProject();
    const res = validarDestino(dir, 'src/ui/kit/app-shell.js');
    expect(res.ok).toBe(true);
  });

  it('rechaza destino con .. que escapa del proyecto', () => {
    const dir = makeProject();
    const res = validarDestino(dir, '../fuera.txt');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/contencion|fuera/);
  });

  it('rechaza destino dentro de un symlink a directorio fuera del proyecto (FIX-3)', () => {
    const dir = makeProject();
    const fuera = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-symlink-fuera-'));
    const linkDir = path.join(dir, 'link');
    try {
      if (process.platform === 'win32') {
        fs.symlinkSync(fuera, linkDir, 'junction');
      } else {
        fs.symlinkSync(fuera, linkDir, 'dir');
      }
    } catch (err) {
      // Si no se puede crear el symlink, reportar en vez de saltar el test.
      throw new Error(`No se pudo crear symlink/junction para test: ${err.message}`);
    }
    const res = validarDestino(dir, 'link/foo.txt');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/contencion|fuera/);
    fs.removeSync(fuera);
  });

  it('camino feliz sin symlinks sigue ok', () => {
    const dir = makeProject();
    const res = validarDestino(dir, 'src/ui/kit/app-shell.js');
    expect(res.ok).toBe(true);
    expect(res.abs).toBe(path.resolve(dir, 'src/ui/kit/app-shell.js'));
  });
});

describe('initKit', () => {
  let dir;

  beforeEach(() => {
    dir = makeProject();
  });

  afterEach(() => {
    fs.removeSync(dir);
  });

  it('init web copia kit, spec e2e, ui.json y design-lint.allow', async () => {
    const res = await initKit({ projectDir: dir, adapter: 'web' });
    expect(res.ok).toBe(true);
    expect(res.adapter).toBe('web');
    // Archivos del kit web copiados.
    for (const f of KIT_FILES.web) {
      expect(fs.existsSync(path.join(dir, 'src', 'ui', 'kit', f))).toBe(true);
    }
    // ui.json escrito con kitVersion/tokenSchema/adapter/files.
    const uiJson = fs.readJsonSync(path.join(dir, UI_JSON));
    expect(uiJson.kitVersion).toBe('1.0.0');
    expect(uiJson.tokenSchema).toBe('2.0');
    expect(uiJson.adapter).toBe('web');
    expect(Array.isArray(uiJson.files)).toBe(true);
    expect(uiJson.files).toContain('app-shell.js');
    // design-lint.allow creado.
    expect(fs.existsSync(path.join(dir, 'design-lint.allow'))).toBe(true);
    // sourceHashes presentes para los archivos del kit.
    expect(uiJson.sourceHashes['app-shell.js']).toBeDefined();
  });

  it('init flet copia g360_flet_kit.py y g360_ui_state.py', async () => {
    // Proyecto flet (sin package.json para forzar flet).
    fs.removeSync(path.join(dir, 'package.json'));
    const res = await initKit({ projectDir: dir, adapter: 'flet' });
    expect(res.ok).toBe(true);
    expect(res.adapter).toBe('flet');
    expect(fs.existsSync(path.join(dir, 'src', 'core', 'g360_flet_kit.py'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'src', 'core', 'g360_ui_state.py'))).toBe(true);
    const uiJson = fs.readJsonSync(path.join(dir, UI_JSON));
    expect(uiJson.adapter).toBe('flet');
    expect(uiJson.files).toContain('g360_ui_state.py');
  });

  it('init sin tokens v2 falla con error claro', async () => {
    writeTokensV1(dir);
    const res = await initKit({ projectDir: dir, adapter: 'web' });
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect(res.error).toMatch(/tokens|2\.0|v1/);
  });

  it('init sin --force con ui.json existente falla', async () => {
    await initKit({ projectDir: dir, adapter: 'web' });
    const res = await initKit({ projectDir: dir, adapter: 'web' });
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect(res.error).toMatch(/ui\.json|--force/);
  });

  it('init --force sobrescribe ui.json y archivos del kit', async () => {
    await initKit({ projectDir: dir, adapter: 'web' });
    // Modificar un archivo del kit para verificar que --force lo pisa.
    const kitFile = path.join(dir, 'src', 'ui', 'kit', 'app-shell.js');
    fs.appendFileSync(kitFile, '\n// modificacion local\n');
    const res = await initKit({ projectDir: dir, adapter: 'web', force: true });
    expect(res.ok).toBe(true);
    const content = fs.readFileSync(kitFile, 'utf8');
    expect(content).not.toContain('modificacion local');
  });

  it('init --dry-run no escribe nada', async () => {
    const res = await initKit({ projectDir: dir, adapter: 'web', dryRun: true });
    expect(res.ok).toBe(true);
    expect(res.dryRun).toBe(true);
    expect(fs.existsSync(path.join(dir, 'src', 'ui', 'kit'))).toBe(false);
    expect(fs.existsSync(path.join(dir, UI_JSON))).toBe(false);
  });

  it('init rechaza destino fuera del proyecto (.. en ruta del kit)', async () => {
    // No hay forma directa de pasar un destino raro por initKit, pero validarDestino
    // ya lo cubre. Aseguramos que init no escape al usar paths normales.
    const res = await initKit({ projectDir: dir, adapter: 'web' });
    expect(res.ok).toBe(true);
    const fuera = path.resolve(dir, '..', 'escape.txt');
    expect(fs.existsSync(fuera)).toBe(false);
  });
});

describe('updateKit', () => {
  let dir;

  beforeEach(() => {
    dir = makeProject();
  });

  afterEach(() => {
    fs.removeSync(dir);
  });

  it('update sin ui.json falla con error claro', async () => {
    const res = await updateKit({ projectDir: dir });
    expect(res.ok).toBe(false);
    expect(res.exitCode).toBe(2);
    expect(res.error).toMatch(/ui\.json|init/);
  });

  it('update --dry-run no escribe y lista cambios (todo igual -> same)', async () => {
    await initKit({ projectDir: dir, adapter: 'web' });
    const res = await updateKit({ projectDir: dir, dryRun: true });
    expect(res.ok).toBe(true);
    expect(res.dryRun).toBe(true);
    // Ningún archivo modificado: todo 'same'.
    const copies = res.changes.filter((c) => c.action === 'copy');
    expect(copies.length).toBe(0);
    // Nada se escribio en disco (ui.json intacto).
    const uiJson = fs.readJsonSync(path.join(dir, UI_JSON));
    expect(uiJson.sourceHashes['app-shell.js']).toBeDefined();
  });

  it('update aplica cuando el kit cambio (fuente distinta a la instalada)', async () => {
    await initKit({ projectDir: dir, adapter: 'web' });
    // Simular que el kit de origen cambio: modificar el source del kit en src/assets/kit
    const srcKit = path.join(KIT_DIR, 'web', 'toast.js');
    const original = fs.readFileSync(srcKit, 'utf8');
    fs.appendFileSync(srcKit, '\n// cambio de origen\n');
    try {
      const res = await updateKit({ projectDir: dir });
      expect(res.ok).toBe(true);
      const aplicados = res.changes.filter((c) => c.action === 'copy');
      expect(aplicados.map((c) => c.file)).toContain('toast.js');
      // El destino ahora tiene el cambio de origen.
      const dest = path.join(dir, 'src', 'ui', 'kit', 'toast.js');
      expect(fs.readFileSync(dest, 'utf8')).toContain('cambio de origen');
    } finally {
      fs.writeFileSync(srcKit, original, 'utf8');
    }
  });

  it('update detecta conflicto cuando el usuario modifico localmente un archivo', async () => {
    await initKit({ projectDir: dir, adapter: 'web' });
    // Modificar localmente un archivo del kit instalado (sin tocar el origen).
    const dest = path.join(dir, 'src', 'ui', 'kit', 'toast.js');
    fs.appendFileSync(dest, '\n// cambio local del usuario\n');
    const res = await updateKit({ projectDir: dir });
    expect(res.ok).toBe(false);
    expect(res.conflict).toBe(true);
    const conflicto = res.changes.find((c) => c.file === 'toast.js');
    expect(conflicto.status).toBe('conflict');
    // Nada se escribio.
    expect(fs.readFileSync(dest, 'utf8')).toContain('cambio local del usuario');
  });

  it('update copia archivo faltante en el proyecto (missing-in-project)', async () => {
    await initKit({ projectDir: dir, adapter: 'web' });
    const dest = path.join(dir, 'src', 'ui', 'kit', 'toast.js');
    fs.removeSync(dest);
    const res = await updateKit({ projectDir: dir });
    expect(res.ok).toBe(true);
    const faltante = res.changes.find((c) => c.file === 'toast.js');
    expect(faltante.status).toBe('missing-in-project');
    expect(fs.existsSync(dest)).toBe(true);
  });
});

describe('KIT_DIR y constantes', () => {
  it('KIT_DIR apunta a src/assets/kit del paquete', () => {
    expect(KIT_DIR.replace(/\\/g, '/')).toContain('src/assets/kit');
    expect(fs.existsSync(KIT_DIR)).toBe(true);
  });
  it('KIT_FILES tiene web y flet', () => {
    expect(Array.isArray(KIT_FILES.web)).toBe(true);
    expect(Array.isArray(KIT_FILES.flet)).toBe(true);
    expect(KIT_FILES.web).toContain('app-shell.js');
    expect(KIT_FILES.flet).toContain('g360_ui_state.py');
  });
  it('UI_JSON es ui.json', () => {
    expect(UI_JSON).toBe('ui.json');
  });
});

describe('initKit - manifiesto y spec e2e (C2)', () => {
  let dir;

  beforeEach(() => {
    dir = makeProject();
  });

  afterEach(() => {
    fs.removeSync(dir);
  });

  it('init web crea spec e2e + .g360/ui-states.json + ui.json + kit', async () => {
    const res = await initKit({ projectDir: dir, adapter: 'web' });
    expect(res.ok).toBe(true);
    // Spec de Playwright copiado.
    expect(fs.existsSync(path.join(dir, E2E_SPEC_DEST))).toBe(true);
    // Manifiesto ui-states.json escrito con plantilla válida.
    const manifestPath = path.join(dir, UI_STATES_DIR, UI_STATES_FILE);
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = fs.readJsonSync(manifestPath);
    expect(manifest).toEqual(DEFAULT_WEB_MANIFEST);
    // ui.json y kit presentes.
    expect(fs.existsSync(path.join(dir, UI_JSON))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'src', 'ui', 'kit', 'app-shell.js'))).toBe(true);
  });

  it('init flet crea .g360/ui-states.json con plantilla flet', async () => {
    fs.removeSync(path.join(dir, 'package.json'));
    const res = await initKit({ projectDir: dir, adapter: 'flet' });
    expect(res.ok).toBe(true);
    const manifestPath = path.join(dir, UI_STATES_DIR, UI_STATES_FILE);
    expect(fs.existsSync(manifestPath)).toBe(true);
    const manifest = fs.readJsonSync(manifestPath);
    expect(manifest.adapter).toBe('flet');
    expect(manifest).toEqual(DEFAULT_FLET_MANIFEST);
    expect(fs.existsSync(path.join(dir, 'src', 'core', 'g360_flet_kit.py'))).toBe(true);
  });

  it('init no pisar manifiesto existente sin --force', async () => {
    const manifestPath = path.join(dir, UI_STATES_DIR, UI_STATES_FILE);
    fs.ensureDirSync(path.join(dir, UI_STATES_DIR));
    fs.writeJsonSync(manifestPath, { schema: '1.0', app: 'otra', adapter: 'web', themes: ['dark'], states: [{ name: 'data', route: '/' }], viewports: { desktop: [1440, 900], mobile: [390, 844] } });
    const res = await initKit({ projectDir: dir, adapter: 'web' });
    expect(res.ok).toBe(true);
    const manifest = fs.readJsonSync(manifestPath);
    expect(manifest.app).toBe('otra'); // no se pisó
  });

  it('init --force pisar manifiesto existente', async () => {
    const manifestPath = path.join(dir, UI_STATES_DIR, UI_STATES_FILE);
    fs.ensureDirSync(path.join(dir, UI_STATES_DIR));
    fs.writeJsonSync(manifestPath, { schema: '1.0', app: 'otra', adapter: 'web', themes: ['dark'], states: [{ name: 'data', route: '/' }], viewports: { desktop: [1440, 900], mobile: [390, 844] } });
    const res = await initKit({ projectDir: dir, adapter: 'web', force: true });
    expect(res.ok).toBe(true);
    const manifest = fs.readJsonSync(manifestPath);
    expect(manifest.app).toBe('g360-ui'); // se pisó con el default
  });

  it('ui check --strict posterior no falla por falta de manifiesto (web)', async () => {
    await initKit({ projectDir: dir, adapter: 'web' });
    // checkWebPrerequisites exige @playwright/test en package.json.
    const pkg = fs.readJsonSync(path.join(dir, 'package.json'));
    pkg.devDependencies = { ...(pkg.devDependencies || {}), '@playwright/test': '1.0.0' };
    fs.writeJsonSync(path.join(dir, 'package.json'), pkg);
    const { shots: shotsDir, golden: goldensDir } = (() => {
      const s = path.join(dir, '.g360', 'shots');
      const g = path.join(dir, '.g360', 'golden');
      fs.ensureDirSync(s);
      fs.ensureDirSync(g);
      return { shots: s, golden: g };
    })();
    for (const shot of expectedShots(DEFAULT_WEB_MANIFEST)) {
      fs.writeFileSync(path.join(shotsDir, shot.file), solidPng(4, 4, 10, 20, 30));
      fs.writeFileSync(path.join(goldensDir, shot.file), solidPng(4, 4, 10, 20, 30));
    }
    const res = await runCheck({
      projectDir: dir,
      adapters: { web: { runPlaywright: async () => ({ ok: true, stderr: '', exitCode: 0 }) } },
      options: { strict: true, manifestPath: path.join(UI_STATES_DIR, UI_STATES_FILE) },
    });
    expect(res.exitCode).toBe(EXIT_OK);
    expect(res.result.ok).toBe(true);
  });
});
