import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest';
import Ajv from 'ajv';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'node:module';
import {
  validateManifest,
  shotName,
  expectedShots,
  checkShots,
  VALID_STATES,
  resolveManifest,
  runFletAdapter,
  checkWebPrerequisites,
  runWebAdapter,
  runContrast,
  runCheck,
  resolvePlaywrightCLI,
  EXIT_OK,
  EXIT_GATE,
  EXIT_TOOL,
} from './ui-check.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const SCHEMA_PATH = path.join(ROOT, 'src/schemas/ui-states.schema.json');
const require = createRequire(import.meta.url);
const { deflateSync } = require('node:zlib');
const osTmpdir = require('node:os').tmpdir;

let tmpDir;

/* ---- Helpers de test: construir PNGs válidos en memoria (patrón png-diff.test.js) ---- */

function crc32(data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let j = 0; j < 8; j++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function encodePng(width, height, colorType, scanlineData) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = Buffer.from(deflateSync(scanlineData));
  const iend = chunk('IEND', Buffer.alloc(0));
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', idat), iend]);
}

function solidPng(width, height, r, g, b, a = 255) {
  const colorType = a === 255 ? 2 : 6;
  const bpp = colorType === 2 ? 3 : 4;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * bpp);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const o = 1 + x * bpp;
      row[o] = r;
      row[o + 1] = g;
      row[o + 2] = b;
      if (bpp === 4) row[o + 3] = a;
    }
    rows.push(row);
  }
  return encodePng(width, height, colorType, Buffer.concat(rows));
}

/** PNG 20x20 colorA con los primeros nPíxeles en colorB -> ratio = nPíxeles/400. */
function pngConParche(nPíxeles, colorA = [10, 20, 30], colorB = [200, 200, 200]) {
  const width = 20;
  const height = 20;
  const bpp = 3;
  const rows = [];
  let puestos = 0;
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * bpp);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const o = 1 + x * bpp;
      if (puestos < nPíxeles) {
        row[o] = colorB[0]; row[o + 1] = colorB[1]; row[o + 2] = colorB[2];
        puestos++;
      } else {
        row[o] = colorA[0]; row[o + 1] = colorA[1]; row[o + 2] = colorA[2];
      }
    }
    rows.push(row);
  }
  return encodePng(width, height, 2, Buffer.concat(rows));
}

/* ---- Manifiesto base válido ---- */

function baseManifest() {
  return {
    schema: '1.0',
    app: 'mi-app',
    adapter: 'web',
    themes: ['dark', 'light'],
    viewports: { desktop: [1440, 900], mobile: [390, 844] },
    states: [
      { name: 'data', route: 'home' },
      { name: 'loading', route: 'carga' },
    ],
    maxDiffRatio: 0.002,
  };
}

describe('ui-states.schema (AJV)', () => {
  let validate;

  beforeAll(() => {
    const ajv = new Ajv({ allErrors: true });
    const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
    validate = ajv.compile(schema);
  });

  it('acepta manifiesto válido completo', () => {
    expect(validate(baseManifest())).toBe(true);
  });

  it('rechaza falta campo requerido schema', () => {
    const { schema: _s, ...rest } = baseManifest();
    expect(validate(rest)).toBe(false);
  });

  it('rechaza app vacío', () => {
    const data = { ...baseManifest(), app: '' };
    expect(validate(data)).toBe(false);
  });

  it('rechaza adapter inválido', () => {
    const data = { ...baseManifest(), adapter: 'flutter' };
    expect(validate(data)).toBe(false);
  });

  it('rechaza maxDiffRatio > 0.01', () => {
    const data = { ...baseManifest(), maxDiffRatio: 0.05 };
    expect(validate(data)).toBe(false);
  });

  it('rechaza estado desconocido', () => {
    const data = { ...baseManifest(), states: [{ name: 'fantasma' }] };
    expect(validate(data)).toBe(false);
  });

  it('rechaza additionalProperties en raíz', () => {
    const data = { ...baseManifest(), campoExtra: true };
    expect(validate(data)).toBe(false);
  });

  it('rechaza additionalProperties en state', () => {
    const data = {
      ...baseManifest(),
      states: [{ name: 'data', campoExtra: 'x' }],
    };
    expect(validate(data)).toBe(false);
  });

  it('rechaza themes vacío (minItems 1)', () => {
    const data = { ...baseManifest(), themes: [] };
    expect(validate(data)).toBe(false);
  });

  it('rechaza viewports sin desktop (objeto requiere ambos)', () => {
    const data = { ...baseManifest(), viewports: { mobile: [390, 844] } };
    expect(validate(data)).toBe(false);
  });
});

describe('validateManifest (chequeos propios)', () => {
  it('manifiesto válido -> valid', () => {
    const res = validateManifest(baseManifest());
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('route con file:// rechazada', () => {
    const data = { ...baseManifest(), states: [{ name: 'data', route: 'file:///etc/passwd' }] };
    const res = validateManifest(data);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('esquema prohibido'))).toBe(true);
  });

  it('route con http:// rechazada', () => {
    const data = { ...baseManifest(), states: [{ name: 'data', route: 'http://evil.com/x' }] };
    const res = validateManifest(data);
    expect(res.valid).toBe(false);
  });

  it('route absoluta rechazada', () => {
    const data = { ...baseManifest(), states: [{ name: 'data', route: '/etc/passwd' }] };
    const res = validateManifest(data);
    expect(res.valid).toBe(false);
  });

  it('route con .. rechazada', () => {
    const data = { ...baseManifest(), states: [{ name: 'data', route: 'a/../b' }] };
    const res = validateManifest(data);
    expect(res.valid).toBe(false);
  });

  it('route relativa same-origin aceptada', () => {
    const data = { ...baseManifest(), states: [{ name: 'data', route: 'home/index' }] };
    const res = validateManifest(data);
    expect(res.valid).toBe(true);
  });

  it('maxDiffRatio > 0.01 rechazado por chequeo propio', () => {
    const data = { ...baseManifest(), maxDiffRatio: 0.02 };
    const res = validateManifest(data);
    expect(res.valid).toBe(false);
  });
});

describe('shotName', () => {
  it('nombre determinista data--dark--desktop.png', () => {
    expect(shotName('data', 'dark', 'desktop')).toBe('data--dark--desktop.png');
  });

  it('nombre determinista error--light--mobile.png', () => {
    expect(shotName('error', 'light', 'mobile')).toBe('error--light--mobile.png');
  });

  it('sanitiza mayúsculas y espacios', () => {
    expect(shotName('Data State', 'Dark Theme', 'Desktop')).toBe(
      'data-state--dark-theme--desktop.png'
    );
  });

  it('sanitiza caracteres raros a guion (determinista)', () => {
    // 'st@te!' -> 'st-te-', '--' separador, 'th#eme' -> 'th-eme', '--', 'vp$' -> 'vp-'
    expect(shotName('st@te!', 'th#eme', 'vp$')).toBe('st-te---th-eme--vp-.png');
  });
});

describe('expectedShots', () => {
  it('2 estados x 2 temas x 2 viewports = 8 combos', () => {
    const shots = expectedShots(baseManifest());
    expect(shots).toHaveLength(8);
    const files = shots.map((s) => s.file);
    expect(files).toContain('data--dark--desktop.png');
    expect(files).toContain('loading--light--mobile.png');
    expect(files).toContain('data--light--desktop.png');
    expect(files).toContain('loading--dark--mobile.png');
  });

  it('cada combo tiene state, theme, viewport, file', () => {
    const shots = expectedShots(baseManifest());
    for (const s of shots) {
      expect(s).toHaveProperty('state');
      expect(s).toHaveProperty('theme');
      expect(s).toHaveProperty('viewport');
      expect(s).toHaveProperty('file');
      expect(VALID_STATES).toContain(s.state);
      expect(['dark', 'light']).toContain(s.theme);
      expect(['desktop', 'mobile']).toContain(s.viewport);
    }
  });

  it('orden determinista: themes exteriores', () => {
    const shots = expectedShots(baseManifest());
    expect(shots[0].theme).toBe('dark');
    expect(shots[4].theme).toBe('light');
  });
});

describe('checkShots', () => {
  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(osTmpdir(), 'g360-ui-check-'));
  });

  afterEach(async () => {
    if (tmpDir) await fs.remove(tmpDir);
  });

  function writeShotsGoldens(shotsDir, goldensDir, files) {
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    for (const { shot, golden } of files) {
      if (shot) fs.writeFileSync(path.join(shotsDir, shot), solidPng(4, 4, 10, 20, 30));
      if (golden) fs.writeFileSync(path.join(goldensDir, golden), solidPng(4, 4, 10, 20, 30));
    }
  }

  /** Escribe shot+golden idénticos para todos los combos esperados del manifiesto. */
  function writeAllExpected(manifest, dir, color = [10, 20, 30]) {
    const { shots: shotsDir, golden: goldensDir } = g360Dirs(dir);
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    for (const shot of expectedShots(manifest)) {
      fs.writeFileSync(path.join(shotsDir, shot.file), solidPng(4, 4, ...color));
      fs.writeFileSync(path.join(goldensDir, shot.file), solidPng(4, 4, ...color));
    }
  }

  function g360Dirs(base) {
    return {
      shots: path.join(base, '.g360', 'shots'),
      golden: path.join(base, '.g360', 'golden'),
    };
  }

  it('shot + golden iguales -> ok', () => {
    const manifest = baseManifest();
    writeAllExpected(manifest, tmpDir);
    const res = checkShots(tmpDir, manifest);
    expect(res.ok).toBe(true);
    expect(res.results).toHaveLength(8);
    for (const r of res.results) {
      expect(r.status).toBe('ok');
      expect(r.ratio).toBe(0);
    }
  });

  it('shot + golden distintos -> diff con ratio > 0', () => {
    const manifest = baseManifest();
    const { shots: shotsDir, golden: goldensDir } = g360Dirs(tmpDir);
    writeAllExpected(manifest, tmpDir);
    // Hace distinto un solo golden.
    fs.writeFileSync(path.join(goldensDir, 'data--dark--desktop.png'), solidPng(4, 4, 200, 200, 200));
    const res = checkShots(tmpDir, manifest);
    expect(res.ok).toBe(false);
    const r = res.results.find((x) => x.file === 'data--dark--desktop.png');
    expect(r.status).toBe('diff');
    expect(r.ratio).toBeGreaterThan(0);
    // Los demás siguen ok.
    const otros = res.results.filter((x) => x.file !== 'data--dark--desktop.png');
    for (const o of otros) expect(o.status).toBe('ok');
  });

  it('shot faltante -> missing-shot (fail)', () => {
    const manifest = baseManifest();
    const { shots: shotsDir, golden: goldensDir } = g360Dirs(tmpDir);
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    const res = checkShots(tmpDir, manifest);
    expect(res.ok).toBe(false);
    const r = res.results.find((x) => x.file === 'data--dark--desktop.png');
    expect(r.status).toBe('missing-shot');
  });

  it('golden faltante (sin update) -> missing-golden (fail)', () => {
    const manifest = baseManifest();
    const { shots: shotsDir, golden: goldensDir } = g360Dirs(tmpDir);
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    fs.writeFileSync(path.join(shotsDir, 'data--dark--desktop.png'), solidPng(4, 4, 10, 20, 30));
    const res = checkShots(tmpDir, manifest);
    expect(res.ok).toBe(false);
    const r = res.results.find((x) => x.file === 'data--dark--desktop.png');
    expect(r.status).toBe('missing-golden');
  });

  it('golden faltante con update=true -> crea golden desde shot y updated', () => {
    const manifest = baseManifest();
    const { shots: shotsDir, golden: goldensDir } = g360Dirs(tmpDir);
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    // Escribe solo los shots (sin goldens); update crea goldens para los 8 esperados.
    for (const shot of expectedShots(manifest)) {
      fs.writeFileSync(path.join(shotsDir, shot.file), solidPng(4, 4, 10, 20, 30));
    }
    const res = checkShots(tmpDir, manifest, { update: true });
    expect(res.ok).toBe(true);
    expect(res.updated).toHaveLength(8);
    expect(res.updated[0].file).toBe('data--dark--desktop.png');
    expect(fs.existsSync(path.join(goldensDir, 'data--dark--desktop.png'))).toBe(true);
    for (const r of res.results) expect(r.status).toBe('updated');
  });

  it('update=true no borra goldens ajenos (no esperados)', () => {
    const manifest = { ...baseManifest(), states: [{ name: 'data' }] };
    const { shots: shotsDir, golden: goldensDir } = g360Dirs(tmpDir);
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    // golden ajeno no esperado (estado loading no está en el manifiesto)
    fs.writeFileSync(path.join(goldensDir, 'loading--dark--desktop.png'), solidPng(4, 4, 1, 2, 3));
    // Escribe todos los shots esperados (4 combos: 1 estado x 2 temas x 2 viewports)
    for (const shot of expectedShots(manifest)) {
      fs.writeFileSync(path.join(shotsDir, shot.file), solidPng(4, 4, 10, 20, 30));
    }
    const res = checkShots(tmpDir, manifest, { update: true });
    expect(fs.existsSync(path.join(goldensDir, 'loading--dark--desktop.png'))).toBe(true);
    expect(res.ok).toBe(true);
    expect(res.updated).toHaveLength(4);
  });

  it('PNG no soportado propaga PngDiffError', () => {
    const manifest = baseManifest();
    const { shots: shotsDir, golden: goldensDir } = g360Dirs(tmpDir);
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    fs.writeFileSync(path.join(shotsDir, 'data--dark--desktop.png'), solidPng(4, 4, 10, 20, 30));
    fs.writeFileSync(path.join(goldensDir, 'data--dark--desktop.png'), Buffer.from('notapng!!'));
    expect(() => checkShots(tmpDir, manifest)).toThrow();
  });
});

/* ========================================================================
   resolveManifest / runFletAdapter / checkWebPrerequisites / runWebAdapter /
   runContrast / runCheck (DI, sin Playwright/Flet reales)
   ======================================================================== */

function g360ManifestDir(base) {
  return path.join(base, '.g360');
}

function writeManifest(base, manifest) {
  const dir = g360ManifestDir(base);
  fs.ensureDirSync(dir);
  fs.writeJsonSync(path.join(dir, 'ui-states.json'), manifest);
  return path.join(dir, 'ui-states.json');
}

function makeFsLike(tmpDir) {
  return {
    existsSync: (p) => fs.existsSync(p),
    readJsonSync: (p) => fs.readJsonSync(p),
    readFileSync: (p) => fs.readFileSync(p),
    copyFileSync: (s, d) => fs.copyFileSync(s, d),
    pathJoin: (...parts) => path.join(...parts),
  };
}

describe('resolveManifest', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-resolve-'));
  });
  afterEach(() => {
    fs.removeSync(tmpDir);
  });

  it('falta manifiesto -> {error}', () => {
    const res = resolveManifest(makeFsLike(tmpDir), tmpDir, '.g360/ui-states.json');
    expect(res.error).toBeDefined();
    expect(res.error).toContain('no encontrado');
  });

  it('manifiesto válido -> {manifest, path}', () => {
    const p = writeManifest(tmpDir, baseManifest());
    const res = resolveManifest(makeFsLike(tmpDir), tmpDir, '.g360/ui-states.json');
    expect(res.manifest).toEqual(baseManifest());
    expect(res.path).toBe(p);
  });

  it('JSON inválido -> {error}', () => {
    const p = writeManifest(tmpDir, baseManifest());
    fs.writeFileSync(p, '{no es json');
    const res = resolveManifest(makeFsLike(tmpDir), tmpDir, '.g360/ui-states.json');
    expect(res.error).toBeDefined();
    expect(res.error).toContain('inválido');
  });
});

describe('runFletAdapter (captureFletApp inyectado)', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-flet-'));
    fs.writeFileSync(path.join(tmpDir, 'main.py'), 'import flet as ft\n');
  });
  afterEach(() => {
    fs.removeSync(tmpDir);
  });

  const manifest = { themes: ['dark'], states: [{ name: 'data' }] };

  it('éxito: llama capture por combo y devuelve status ok', async () => {
    const calls = [];
    const res = await runFletAdapter({
      captureFletApp: async (o) => { calls.push(o); return { ok: true }; },
      projectDir: tmpDir, manifest, shotsDir: tmpDir,
    });
    expect(res).toHaveLength(2); // 1 tema x 1 estado x 2 viewports
    for (const r of res) expect(r.status).toBe('ok');
    expect(calls).toHaveLength(2);
  });

  it('fallo de captura -> status capture-error con error', async () => {
    const res = await runFletAdapter({
      captureFletApp: async () => ({ ok: false, stderr: 'no render' }),
      projectDir: tmpDir, manifest, shotsDir: tmpDir,
    });
    expect(res[0].status).toBe('capture-error');
    expect(res[0].error).toBe('no render');
  });

  it('entry faltante -> lanza error', async () => {
    const noEntry = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-flet-noentry-'));
    try {
      await expect(runFletAdapter({
        captureFletApp: async () => ({ ok: true }),
        projectDir: noEntry, manifest, shotsDir: noEntry,
      })).rejects.toThrow(/no se encontró entrypoint Flet/);
    } finally {
      fs.removeSync(noEntry);
    }
  });
});

describe('checkWebPrerequisites', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-web-'));
  });
  afterEach(() => {
    fs.removeSync(tmpDir);
  });

  it('falta package.json -> missing: package.json', () => {
    const res = checkWebPrerequisites(makeFsLike(tmpDir), tmpDir);
    expect(res.ok).toBe(false);
    expect(res.missing).toContain('package.json');
  });

  it('falta @playwright/test -> missing accionable', () => {
    fs.writeJsonSync(path.join(tmpDir, 'package.json'), { dependencies: {}, devDependencies: {} });
    const res = checkWebPrerequisites(makeFsLike(tmpDir), tmpDir);
    expect(res.ok).toBe(false);
    expect(res.missing).toContain('@playwright/test');
  });

  it('falta spec -> missing: e2e/g360-ui.spec.ts', () => {
    fs.writeJsonSync(path.join(tmpDir, 'package.json'), {
      dependencies: {},
      devDependencies: { '@playwright/test': '1.0.0' },
    });
    const res = checkWebPrerequisites(makeFsLike(tmpDir), tmpDir);
    expect(res.ok).toBe(false);
    expect(res.missing).toContain('e2e/g360-ui.spec.ts');
  });

  it('todo presente -> ok', () => {
    fs.writeJsonSync(path.join(tmpDir, 'package.json'), {
      dependencies: {},
      devDependencies: { '@playwright/test': '1.0.0' },
    });
    fs.mkdirSync(path.join(tmpDir, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'e2e', 'g360-ui.spec.ts'), '');
    const res = checkWebPrerequisites(makeFsLike(tmpDir), tmpDir);
    expect(res.ok).toBe(true);
    expect(res.missing).toEqual([]);
  });
});

describe('runWebAdapter (runner inyectado)', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-webad-'));
    fs.writeJsonSync(path.join(tmpDir, 'package.json'), {
      dependencies: {},
      devDependencies: { '@playwright/test': '1.0.0' },
    });
    fs.mkdirSync(path.join(tmpDir, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'e2e', 'g360-ui.spec.ts'), '');
  });
  afterEach(() => {
    fs.removeSync(tmpDir);
  });

  const manifest = { themes: ['dark'], states: [{ name: 'data' }] };

  it('ok: runner devuelve ok -> todos los shots ok', async () => {
    const res = await runWebAdapter({
      runPlaywright: async () => ({ ok: true, stderr: '', exitCode: 0 }),
      projectDir: tmpDir, manifest, shotsDir: tmpDir,
    });
    expect(res).toHaveLength(2); // 1 tema x 1 estado x 2 viewports
    for (const r of res) expect(r.status).toBe('ok');
  });

  it('CI=1 sin PLAYWRIGHT_BROWSERS_PATH -> error accionable, nunca instala', async () => {
    const prev = process.env.CI;
    const prevBp = process.env.PLAYWRIGHT_BROWSERS_PATH;
    process.env.CI = '1';
    delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    try {
      await expect(runWebAdapter({
        projectDir: tmpDir, manifest, shotsDir: tmpDir, offline: true,
      })).rejects.toThrow(/PLAYWRIGHT_BROWSERS_PATH/);
    } finally {
      if (prev === undefined) delete process.env.CI; else process.env.CI = prev;
      if (prevBp === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH; else process.env.PLAYWRIGHT_BROWSERS_PATH = prevBp;
    }
  });

  it('runner falla -> capture-error para todos los shots', async () => {
    const res = await runWebAdapter({
      runPlaywright: async () => ({ ok: false, stderr: 'boom', exitCode: 1 }),
      projectDir: tmpDir, manifest, shotsDir: tmpDir,
    });
    for (const r of res) expect(r.status).toBe('capture-error');
  });
});

describe('runContrast', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-contrast-'));
  });
  afterEach(() => {
    fs.removeSync(tmpDir);
  });

  it('tokens que pasan -> ok, sin issues', () => {
    // bg dark sobre text light da ratio alto; tokens construidos a mano.
    const fsLike = makeFsLike(tmpDir);
    const res = runContrast(fsLike, tmpDir);
    // resolveTokens lee assets del repo (offline, disponibles); espera ok o issues claras.
    expect(res).toHaveProperty('ok');
    expect(res).toHaveProperty('issues');
    expect(Array.isArray(res.issues)).toBe(true);
  });

  // W1: runContrast resuelve los tokens del proyecto (skill.json), no los defaults vacios.
  it('W1: usa los tokens del proyecto (skill/accent propios) para el contraste', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'skill.json'),
      JSON.stringify({ skill: 'moderno', accentFamily: 'emerald' })
    );
    const fsLike = makeFsLike(tmpDir);
    const res = runContrast(fsLike, tmpDir);
    expect(res.ok).toBe(true);
    expect(res.resolved).toBeDefined();
    // El acento del proyecto moderno es el de la familia emerald (#00d084), no el default.
    expect(res.resolved.dark.accent).toBe('#00d084');
    expect(res.resolved.light.accent).toBe('#047857');
  });
});

function runCheckDirs(base) {
  return {
    shots: path.join(base, '.g360', 'shots'),
    golden: path.join(base, '.g360', 'golden'),
  };
}

describe('runCheck (exit codes)', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-runcheck-'));
    fs.writeFileSync(path.join(tmpDir, 'main.py'), 'import flet as ft\n');
    fs.writeJsonSync(path.join(tmpDir, 'package.json'), {
      dependencies: {},
      devDependencies: { '@playwright/test': '1.0.0' },
    });
    fs.mkdirSync(path.join(tmpDir, 'e2e'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'e2e', 'g360-ui.spec.ts'), '');
  });
  afterEach(() => {
    fs.removeSync(tmpDir);
  });

  const manifest = baseManifest();

  it('manifiesto inválido (faltante) sin strict -> exit 2', async () => {
    const res = await runCheck({ projectDir: tmpDir });
    expect(res.exitCode).toBe(EXIT_TOOL);
    expect(res.result.ok).toBe(false);
    expect(res.result.stage).toBe('manifest');
  });

  it('manifiesto faltante con strict -> exit 1', async () => {
    const res = await runCheck({ projectDir: tmpDir, options: { strict: true } });
    expect(res.exitCode).toBe(EXIT_GATE);
  });

  it('--update con CI=1 -> error (exit 2)', async () => {
    const prevCI = process.env.CI;
    const prevBp = process.env.PLAYWRIGHT_BROWSERS_PATH;
    process.env.CI = '1';
    process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(tmpDir, 'browsers');
    try {
      writeManifest(tmpDir, manifest);
      const { shots: shotsDir, golden: goldensDir } = runCheckDirs(tmpDir);
      fs.ensureDirSync(shotsDir);
      fs.ensureDirSync(goldensDir);
      for (const s of expectedShots(manifest)) {
        fs.writeFileSync(path.join(shotsDir, s.file), solidPng(4, 4, 10, 20, 30));
        fs.writeFileSync(path.join(goldensDir, s.file), solidPng(4, 4, 10, 20, 30));
      }
      const goldenFile = path.join(goldensDir, 'data--dark--desktop.png');
      const contenidoAntes = fs.readFileSync(goldenFile);
      const mtimeAntes = fs.statSync(goldenFile).mtimeMs;
      const res = await runCheck({
        projectDir: tmpDir,
        adapters: { web: { runPlaywright: async () => ({ ok: true, stderr: '', exitCode: 0 }) } },
        options: { update: true },
      });
      expect(res.exitCode).toBe(EXIT_TOOL);
      expect(res.result.error).toContain('CI=1');
      // Con CI=1 el guard va ANTES de checkShots: golden/ no se toca.
      expect(fs.readFileSync(goldenFile)).toEqual(contenidoAntes);
      expect(fs.statSync(goldenFile).mtimeMs).toBe(mtimeAntes);
    } finally {
      if (prevCI === undefined) delete process.env.CI; else process.env.CI = prevCI;
      if (prevBp === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH; else process.env.PLAYWRIGHT_BROWSERS_PATH = prevBp;
    }
  });

  it('--json parseable (vía runCheck resultado ok con goldens iguales)', async () => {
    writeManifest(tmpDir, manifest);
    const { shots: shotsDir, golden: goldensDir } = runCheckDirs(tmpDir);
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    for (const s of expectedShots(manifest)) {
      fs.writeFileSync(path.join(shotsDir, s.file), solidPng(4, 4, 10, 20, 30));
      fs.writeFileSync(path.join(goldensDir, s.file), solidPng(4, 4, 10, 20, 30));
    }
    const res = await runCheck({
      projectDir: tmpDir,
      adapters: { web: { runPlaywright: async () => ({ ok: true, stderr: '', exitCode: 0 }) } },
    });
    expect(res.exitCode).toBe(EXIT_OK);
    expect(res.result.ok).toBe(true);
    expect(JSON.stringify(res.result)).toBeDefined();
  });

  it('W2: manifiesto con maxDiffRatio alto permite un diff que con default falla', async () => {
    const manifiestoAlto = { ...manifest, maxDiffRatio: 0.01 };
    writeManifest(tmpDir, manifiestoAlto);
    const { shots: shotsDir, golden: goldensDir } = runCheckDirs(tmpDir);
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    // 2 px distintos de 400 -> ratio 0.005: con default 0.002 falla, con 0.01 pasa.
    fs.writeFileSync(path.join(shotsDir, 'data--dark--desktop.png'), pngConParche(2));
    fs.writeFileSync(path.join(goldensDir, 'data--dark--desktop.png'), solidPng(20, 20, 10, 20, 30));
    // El resto de los combos iguales -> ok.
    for (const s of expectedShots(manifiestoAlto)) {
      if (s.file === 'data--dark--desktop.png') continue;
      fs.writeFileSync(path.join(shotsDir, s.file), solidPng(20, 20, 10, 20, 30));
      fs.writeFileSync(path.join(goldensDir, s.file), solidPng(20, 20, 10, 20, 30));
    }
    const res = await runCheck({
      projectDir: tmpDir,
      adapters: { web: { runPlaywright: async () => ({ ok: true, stderr: '', exitCode: 0 }) } },
    });
    expect(res.exitCode).toBe(EXIT_OK);
    expect(res.result.ok).toBe(true);
    const r = res.result.shots.results.find((x) => x.file === 'data--dark--desktop.png');
    expect(r.status).toBe('ok');
    expect(r.ratio).toBe(0.005);
  });
});

describe('resolvePlaywrightCLI (C5)', () => {
  let dir;
  const nodeModules = 'node_modules';

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-pw-cli-'));
  });
  afterEach(() => {
    fs.removeSync(dir);
  });

  it('detecta @playwright/test/cli.js', () => {
    fs.mkdirSync(path.join(dir, nodeModules, '@playwright', 'test'), { recursive: true });
    fs.writeFileSync(path.join(dir, nodeModules, '@playwright', 'test', 'cli.js'), '');
    expect(resolvePlaywrightCLI(dir)).toBe(path.join(dir, nodeModules, '@playwright', 'test', 'cli.js'));
  });

  it('detecta playwright/cli.js como fallback', () => {
    fs.mkdirSync(path.join(dir, nodeModules, 'playwright'), { recursive: true });
    fs.writeFileSync(path.join(dir, nodeModules, 'playwright', 'cli.js'), '');
    expect(resolvePlaywrightCLI(dir)).toBe(path.join(dir, nodeModules, 'playwright', 'cli.js'));
  });

  it('retorna null si no hay CLI de Playwright', () => {
    fs.mkdirSync(path.join(dir, nodeModules), { recursive: true });
    expect(resolvePlaywrightCLI(dir)).toBeNull();
  });
});
