/**
 * @file ui.test.js
 * @description Tests para el comando g360 ui check (uiCheck con adaptadores stub).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { uiCheck } from './ui.js';
import { uiInit, uiUpdate } from './ui.js';
import { EXIT_OK, EXIT_GATE, EXIT_TOOL } from '../lib/ui-check.js';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { deflateSync } = require('node:zlib');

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

function solidPng(width, height, r, g, b) {
  const bpp = 3;
  const row = Buffer.alloc(1 + width * bpp);
  row[0] = 0;
  for (let x = 0; x < width; x++) {
    const o = 1 + x * bpp;
    row[o] = r;
    row[o + 1] = g;
    row[o + 2] = b;
  }
  const rows = [];
  for (let y = 0; y < height; y++) rows.push(row);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = Buffer.from(deflateSync(Buffer.concat(rows)));
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('uiCheck command', () => {
  let testDir;
  let logs;
  let errors;

  beforeEach(() => {
    logs = [];
    errors = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => logs.push(args.join(' ')));
    vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args.join(' ')));
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-ui-cmd-'));
    fs.writeFileSync(path.join(testDir, 'main.py'), 'import flet as ft\n');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.removeSync(testDir);
  });

  const baseManifest = {
    schema: '1.0',
    app: 'mi-app',
    adapter: 'flet',
    themes: ['dark'],
    states: [{ name: 'data', route: 'home' }],
    viewports: { desktop: [1440, 900], mobile: [390, 844] },
    maxDiffRatio: 0.002,
  };

  function writeManifest(manifest = baseManifest) {
    const dir = path.join(testDir, '.g360');
    fs.ensureDirSync(dir);
    fs.writeJsonSync(path.join(dir, 'ui-states.json'), manifest);
  }

  function writeShotsGoldens() {
    const shotsDir = path.join(testDir, '.g360', 'shots');
    const goldensDir = path.join(testDir, '.g360', 'golden');
    fs.ensureDirSync(shotsDir);
    fs.ensureDirSync(goldensDir);
    const png = solidPng(4, 4, 10, 20, 30);
    for (const shot of [
      'data--dark--desktop.png',
      'data--dark--mobile.png',
    ]) {
      fs.writeFileSync(path.join(shotsDir, shot), png);
      fs.writeFileSync(path.join(goldensDir, shot), png);
    }
  }

  const stubAdapter = {
    flet: {
      captureFletApp: async () => ({ ok: true }),
      entryOverride: null,
      readyTimeout: null,
    },
    web: {},
  };

  it('check --json con manifiesto válido y adaptador stub -> JSON parseable', async () => {
    writeManifest();
    writeShotsGoldens();
    const code = await uiCheck(testDir, { json: true }, stubAdapter);
    expect([EXIT_OK, EXIT_GATE, EXIT_TOOL]).toContain(code);
    const jsonLine = logs.find((l) => l.trim().startsWith('{'));
    expect(jsonLine).toBeDefined();
    const parsed = JSON.parse(jsonLine);
    expect(parsed.exitCode).toBe(code);
  });

  it('check --ready-timeout pasa el numero al adaptador flet', async () => {
    writeManifest();
    writeShotsGoldens();
    fs.writeJsonSync(path.join(testDir, 'g360-tokens.json'), { schema: '2.0' });
    let received;
    const adapter = {
      flet: {
        captureFletApp: async (opts) => { received = opts.readyTimeout; return { ok: true }; },
      },
      web: {},
    };
    const code = await uiCheck(testDir, { readyTimeout: '2000' }, adapter);
    expect(received).toBe(2000);
  });

  it('check sin --ready-timeout deja readyTimeout null en el adaptador flet', async () => {
    writeManifest();
    writeShotsGoldens();
    fs.writeJsonSync(path.join(testDir, 'g360-tokens.json'), { schema: '2.0' });
    let received;
    const adapter = {
      flet: {
        captureFletApp: async (opts) => { received = opts.readyTimeout; return { ok: true }; },
      },
      web: {},
    };
    const code = await uiCheck(testDir, {}, adapter);
    expect(received).toBeNull();
    expect(code).toBe(EXIT_OK);
  });

  it('check --contrast con manifiesto válido -> ejecuta contraste y retorna código definido', async () => {
    writeManifest();
    writeShotsGoldens();
    const code = await uiCheck(testDir, { contrast: true }, stubAdapter);
    expect([EXIT_OK, EXIT_GATE, EXIT_TOOL]).toContain(code);
    const output = [...logs, ...errors].join(' ');
    // Si el contraste de los tokens del repo falla, se reporta el error; si pasa, se loguea OK.
    expect(output).toMatch(/Contraste|contraste|WCAG|tokens/);
  });

  it('falta manifiesto sin --strict -> exit 2 (tool) y mensaje de error', async () => {
    const code = await uiCheck(testDir, {}, stubAdapter);
    expect(code).toBe(EXIT_TOOL);
    expect(errors.join(' ')).toMatch(/no encontrado|Manifiesto/);
  });

  it('falta manifiesto con --strict -> exit 1 (gate)', async () => {
    const code = await uiCheck(testDir, { strict: true }, stubAdapter);
    expect(code).toBe(EXIT_GATE);
  });
});

describe('uiInit / uiUpdate commands', () => {
  let testDir;

  beforeEach(() => {
    testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-ui-cmd-init-'));
    fs.writeJsonSync(path.join(testDir, 'package.json'), { name: 'test-app', devDependencies: { vite: '5.0.0' } });
    fs.writeJsonSync(path.join(testDir, 'g360-tokens.json'), { schema: '2.0', dark: {}, light: {} });
  });

  afterEach(() => {
    fs.removeSync(testDir);
    vi.restoreAllMocks();
  });

  it('ui init web copia kit + ui.json y retorna 0', async () => {
    const logs = [];
    vi.spyOn(console, 'log').mockImplementation((...args) => logs.push(args.join(' ')));
    const code = await uiInit(testDir, { adapter: 'web' });
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(testDir, 'src', 'ui', 'kit', 'app-shell.js'))).toBe(true);
    expect(fs.existsSync(path.join(testDir, 'ui.json'))).toBe(true);
    const uiJson = fs.readJsonSync(path.join(testDir, 'ui.json'));
    expect(uiJson.adapter).toBe('web');
    expect(uiJson.tokenSchema).toBe('2.0');
  });

  it('ui init flet copia g360_flet_kit.py y g360_ui_state.py', async () => {
    fs.removeSync(path.join(testDir, 'package.json'));
    const code = await uiInit(testDir, { adapter: 'flet' });
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(testDir, 'src', 'core', 'g360_flet_kit.py'))).toBe(true);
    expect(fs.existsSync(path.join(testDir, 'src', 'core', 'g360_ui_state.py'))).toBe(true);
    const uiJson = fs.readJsonSync(path.join(testDir, 'ui.json'));
    expect(uiJson.adapter).toBe('flet');
  });

  it('ui init sin tokens v2 retorna 2 y mensaje claro', async () => {
    fs.writeJsonSync(path.join(testDir, 'g360-tokens.json'), { schema: '1.0', dark: {}, light: {} });
    const code = await uiInit(testDir, { adapter: 'web' });
    expect(code).toBe(2);
  });

  it('ui init sin --force con ui.json existente retorna 2', async () => {
    await uiInit(testDir, { adapter: 'web' });
    const code = await uiInit(testDir, { adapter: 'web' });
    expect(code).toBe(2);
  });

  it('ui init --force sobrescribe', async () => {
    await uiInit(testDir, { adapter: 'web' });
    const kitFile = path.join(testDir, 'src', 'ui', 'kit', 'app-shell.js');
    fs.appendFileSync(kitFile, '\n// local\n');
    const code = await uiInit(testDir, { adapter: 'web', force: true });
    expect(code).toBe(0);
    expect(fs.readFileSync(kitFile, 'utf8')).not.toContain('// local');
  });

  it('ui init --dry-run no escribe', async () => {
    const code = await uiInit(testDir, { adapter: 'web', dryRun: true });
    expect(code).toBe(0);
    expect(fs.existsSync(path.join(testDir, 'src', 'ui', 'kit'))).toBe(false);
    expect(fs.existsSync(path.join(testDir, 'ui.json'))).toBe(false);
  });

  it('ui update sin ui.json retorna 2', async () => {
    const code = await uiUpdate(testDir);
    expect(code).toBe(2);
  });

  it('ui update --dry-run no escribe y lista cambios', async () => {
    await uiInit(testDir, { adapter: 'web' });
    const code = await uiUpdate(testDir, { dryRun: true });
    expect(code).toBe(0);
    // Todo igual: nada que copiar.
    expect(fs.existsSync(path.join(testDir, 'src', 'ui', 'kit', 'app-shell.js'))).toBe(true);
  });

  it('ui update aplica cuando el kit de origen cambio', async () => {
    await uiInit(testDir, { adapter: 'web' });
    const srcKit = path.join('src', 'assets', 'kit', 'web', 'toast.js');
    const absKit = path.resolve(__dirname, '..', '..', srcKit);
    const original = fs.readFileSync(absKit, 'utf8');
    fs.appendFileSync(absKit, '\n// origen cambio\n');
    try {
      const code = await uiUpdate(testDir);
      expect(code).toBe(0);
      const dest = path.join(testDir, 'src', 'ui', 'kit', 'toast.js');
      expect(fs.readFileSync(dest, 'utf8')).toContain('origen cambio');
    } finally {
      fs.writeFileSync(absKit, original, 'utf8');
    }
  });

  it('ui update detecta conflicto de archivo modificado localmente', async () => {
    await uiInit(testDir, { adapter: 'web' });
    const dest = path.join(testDir, 'src', 'ui', 'kit', 'toast.js');
    fs.appendFileSync(dest, '\n// local cambio\n');
    const code = await uiUpdate(testDir);
    expect(code).toBe(2);
    expect(fs.readFileSync(dest, 'utf8')).toContain('// local cambio');
  });
});
