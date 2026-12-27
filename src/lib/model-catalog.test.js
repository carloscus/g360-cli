/**
 * @file src/lib/model-catalog.test.js
 * @description Tests para validarCatalogoModelos: assets reales (assert ok) +
 * mutaciones en directorios temporales (fs.mkdtemp / fs.remove). Sin red,
 * sin vi.mock de fs.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { validarCatalogoModelos, lineaOkModeloCatalog } from './model-catalog.js';

const ROOT = path.resolve(__dirname, '..', '..');
const SNAPSHOT_PATH = path.join(
  ROOT,
  'src',
  'assets',
  'config',
  'model-catalog.snapshot.json'
);
const FALLBACKS_PATH = path.join(
  ROOT,
  'src',
  'assets',
  'config',
  'model-fallbacks.json'
);
const EQUIVALENCES_PATH = path.join(
  ROOT,
  'src',
  'assets',
  'config',
  'model-equivalences.json'
);

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-catalog-test-'));
});

afterEach(() => {
  fs.removeSync(tmpDir);
});

function copiarAssets(tmp) {
  fs.copySync(SNAPSHOT_PATH, path.join(tmp, 'model-catalog.snapshot.json'));
  fs.copySync(FALLBACKS_PATH, path.join(tmp, 'model-fallbacks.json'));
  fs.copySync(EQUIVALENCES_PATH, path.join(tmp, 'model-equivalences.json'));
  return {
    snapshotPath: path.join(tmp, 'model-catalog.snapshot.json'),
    fallbacksPath: path.join(tmp, 'model-fallbacks.json'),
    equivalencesPath: path.join(tmp, 'model-equivalences.json'),
  };
}

function escribirJson(tmp, nombre, objeto) {
  const p = path.join(tmp, nombre);
  fs.writeJsonSync(p, objeto, { spaces: 2 });
  return p;
}

describe('model-catalog — assets reales (assert ok)', () => {
  it('valida el catálogo real sin errores', () => {
    const resultado = validarCatalogoModelos({
      snapshotPath: SNAPSHOT_PATH,
      fallbacksPath: FALLBACKS_PATH,
      equivalencesPath: EQUIVALENCES_PATH,
    });
    expect(resultado.ok).toBe(true);
    expect(resultado.errores).toEqual([]);
    expect(resultado.resumen.idsSnapshot).toBe(1030);
    expect(resultado.resumen.slotsFallback).toBe(50);
    expect(resultado.resumen.equivalencias).toBe(50);
    expect(resultado.resumen.rolesMirror).toBe(10);
  });

  it('lineaOkModeloCatalog deriva el mensaje de los datos', () => {
    const resultado = validarCatalogoModelos({
      snapshotPath: SNAPSHOT_PATH,
      fallbacksPath: FALLBACKS_PATH,
      equivalencesPath: EQUIVALENCES_PATH,
    });
    expect(lineaOkModeloCatalog(resultado.resumen)).toBe(
      `✅ model-catalog-snapshot: 1030 ids, 50 slots fallback, 50 equivalencias, mirror OK`
    );
  });
});

describe('model-catalog — mutaciones en tmp (fallbacks)', () => {
  it('id faltante en un fallback => exit 1 con mensaje que incluya el id', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const fallbacks = fs.readJsonSync(fallbacksPath);
    // Cambiar el fallback 2 de security-auditor a un id que no existe en el snapshot.
    fallbacks.roles['security-auditor'].fallbacks[1] = 'nada/nada-no-existe#low';
    fs.writeJsonSync(fallbacksPath, fallbacks, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    const idsFaltantes = resultado.errores.filter((e) =>
      e.includes('no existe en el snapshot')
    );
    expect(idsFaltantes.length).toBeGreaterThan(0);
    expect(idsFaltantes[0]).toContain('nada-no-existe');
  });

  it('id faltante en canonical de equivalences => error que incluya el id', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const equivalences = fs.readJsonSync(equivalencesPath);
    equivalences.roles['guardian'].models[2].canonical = 'nada/nada-no-existe#none';
    fs.writeJsonSync(equivalencesPath, equivalences, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('nada-no-existe'))).toBe(true);
  });

  it('tui_ids.opencode diferente a canonical => error que incluya el rol', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const equivalences = fs.readJsonSync(equivalencesPath);
    equivalences.roles['qa-specialist'].models[2].tui_ids.opencode =
      'otro/otro#none';
    fs.writeJsonSync(equivalencesPath, equivalences, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes("tui_ids.opencode"))).toBe(true);
    expect(resultado.errores.some((e) => e.includes('qa-specialist'))).toBe(true);
  });
});

describe('model-catalog — drift de roles, orden y variante', () => {
  it('drift de roles: rol en fallbacks pero no en equivalences => error', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const equivalences = fs.readJsonSync(equivalencesPath);
    delete equivalences.roles['guardian'];
    fs.writeJsonSync(equivalencesPath, equivalences, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('guardian'))).toBe(true);
  });

  it('drift de orden: canonical desordenado respecto a fallbacks => error', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const equivalences = fs.readJsonSync(equivalencesPath);
    // Intercambiar los dos primeros modelos de architect (rompe orden vs fallbacks).
    const arch = equivalences.roles['architect'].models;
    [arch[0], arch[1]] = [arch[1], arch[0]];
    fs.writeJsonSync(equivalencesPath, equivalences, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('architect'))).toBe(true);
  });

  it('drift de variante: canonical con variante distinta al fallback => error', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const equivalences = fs.readJsonSync(equivalencesPath);
    equivalences.roles['proposer'].models[2].canonical =
      'opencode/hy4-flash-free#low'; // fallback es opencode/big-pickle#none
    fs.writeJsonSync(equivalencesPath, equivalences, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes("canonical 'opencode/hy4-flash-free#low' != fallback"))).toBe(true);
  });
});

describe('model-catalog — mutaciones de snapshot', () => {
  it('snapshot con duplicado => error que incluya el id', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    // Duplicar un id válido dentro de agnes.
    snapshot.providers['agnes'].push('agnes/agnes-2.5-flash');
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('duplicado'))).toBe(true);
    expect(resultado.errores.some((e) => e.includes('agnes-2.5-flash'))).toBe(true);
  });

  it('snapshot no ordenado => error', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    // Desordenar los ids de agnes.
    snapshot.providers['agnes'] = [
      'agnes/agnes-3.0-flash',
      'agnes/agnes-2.5-flash',
      'agnes/agnes-2.5-pro-alpha',
    ];
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('no ordenados'))).toBe(true);
  });

  it('snapshot con prefijo inválido (id no pertenece a su proveedor) => error', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    // Meter un id de nvidia dentro de agnes (prefijo inválido).
    snapshot.providers['agnes'].push('nvidia/otro-modelo');
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('inválido para proveedor'))).toBe(true);
  });

  it('snapshot con id que contiene # => error', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    snapshot.providers['agnes'].push('agnes/agnes-mal#x');
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('#'))).toBe(true);
  });

  it('snapshot con version distinta de 1 => error', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    snapshot.version = 2;
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('version'))).toBe(true);
  });

  it('source incorrecto => error', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    snapshot.source.command = 'otro comando';
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('source'))).toBe(true);
  });
});

describe('model-catalog — family', () => {
  it('family === basename del canonical es válido', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const equivalences = fs.readJsonSync(equivalencesPath);
    // family correcta (basename) para el primero de architect.
    equivalences.roles['architect'].models[0].family =
      'nemotron-3.5-super-vl-120b-a12b';
    fs.writeJsonSync(equivalencesPath, equivalences, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(true);
    expect(resultado.errores).toEqual([]);
  });

  it('family centinela dynamic/unresolved es válido', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const equivalences = fs.readJsonSync(equivalencesPath);
    equivalences.roles['architect'].models[0].family = 'dynamic';
    fs.writeJsonSync(equivalencesPath, equivalences, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(true);
  });

  it('family distinta al basename y no centinela => error', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const equivalences = fs.readJsonSync(equivalencesPath);
    equivalences.roles['architect'].models[0].family = 'familia-inventada';
    fs.writeJsonSync(equivalencesPath, equivalences, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('family'))).toBe(true);
  });
});

describe('model-catalog — validaciones de claves raíz y estructuras vacías', () => {
  it('snapshot con clave raíz extra (_meta) => error', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    snapshot._meta = { totalIds: 1030, totalProveedores: 8 };
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes("clave raíz no permitida '_meta'"))).toBe(true);
  });

  it('snapshot con clave source extra => error', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    snapshot.source.otro = 'x';
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes("clave source no permitida 'otro'"))).toBe(true);
  });

  it('snapshot providers vacío ({}) => error', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    snapshot.providers = {};
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('providers debe ser un objeto no vacío'))).toBe(true);
  });

  it('snapshot proveedor con array vacío => error', () => {
    const { fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const snapshot = fs.readJsonSync(SNAPSHOT_PATH);
    snapshot.providers['agnes'] = [];
    const p = escribirJson(tmpDir, 'model-catalog.snapshot.json', snapshot);

    const resultado = validarCatalogoModelos({
      snapshotPath: p,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes('debe tener un arreglo de ids no vacío'))).toBe(true);
  });

  it('fallbacks rol sin primary => error', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const fallbacks = fs.readJsonSync(fallbacksPath);
    delete fallbacks.roles['architect'].primary;
    fs.writeJsonSync(fallbacksPath, fallbacks, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes("rol 'architect' inválido (primary/fallbacks)"))).toBe(true);
  });

  it('fallbacks rol con fallbacks no-array => error', () => {
    const { snapshotPath, fallbacksPath, equivalencesPath } = copiarAssets(tmpDir);
    const fallbacks = fs.readJsonSync(fallbacksPath);
    fallbacks.roles['architect'].fallbacks = 'no-es-un-array';
    fs.writeJsonSync(fallbacksPath, fallbacks, { spaces: 2 });

    const resultado = validarCatalogoModelos({
      snapshotPath,
      fallbacksPath,
      equivalencesPath,
    });
    expect(resultado.ok).toBe(false);
    expect(resultado.errores.some((e) => e.includes("rol 'architect' inválido (primary/fallbacks)"))).toBe(true);
  });
});
