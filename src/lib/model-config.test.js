import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { normalizeFallbacks, normalizeV1, normalizeV2 } from './model-config.js';

const FALLBACKS_PATH = path.resolve(
  __dirname,
  '..',
  'assets',
  'config',
  'model-fallbacks.json'
);

describe('model-config — endurecimiento de contrato v2 (Tramo 2 C3)', () => {
  describe('normalizeV2 — roles vacíos', () => {
    it('roles: {} lanza /al menos un rol/', () => {
      expect(() => normalizeV2({})).toThrow(/al menos un rol/);
    });
  });

  describe('normalizeV2 — IDs con espacios (P1, literales aprobados)', () => {
    it("' m2 ' en fallbacks lanza /modelo inválido \\(con espacios\\)/", () => {
      const roles = {
        reviewer: { primary: 'm1', fallbacks: [' m2 ', 'm3'] },
      };
      expect(() => normalizeV2(roles)).toThrow(
        /modelo inválido \(con espacios\)/
      );
    });

    it("'' en fallbacks sigue lanzando /fallback inválido/ (BASE intacto)", () => {
      const roles = {
        reviewer: { primary: 'm1', fallbacks: ['', 'm2'] },
      };
      expect(() => normalizeV2(roles)).toThrow(/fallback inválido/);
    });

    it("primary: ' m1 ' lanza /modelo inválido \\(con espacios\\)/", () => {
      const roles = {
        reviewer: { primary: ' m1 ', fallbacks: ['m2'] },
      };
      expect(() => normalizeV2(roles)).toThrow(
        /modelo inválido \(con espacios\)/
      );
    });
  });

  describe('normalizeV1 — IDs con espacios (P1, literales aprobados)', () => {
    it("' m2 ' en v1 lanza /modelo inválido \\(con espacios\\)/", () => {
      const v1 = {
        reviewer: ['m1', ' m2 '],
      };
      expect(() => normalizeV1(v1)).toThrow(/modelo inválido \(con espacios\)/);
    });

    it("'' en v1 sigue lanzando /modelo inválido/ (BASE intacto)", () => {
      const v1 = {
        reviewer: ['m1', ''],
      };
      expect(() => normalizeV1(v1)).toThrow(/modelo inválido/);
    });
  });

  describe('normalizeFallbacks — AD-5 con precisión V-5 (versión)', () => {
    it('version: 3 lanza /no soportada: 3/', () => {
      expect(() => normalizeFallbacks({ version: 3, roles: {} })).toThrow(
        /no soportada: 3/
      );
    });

    it('version: "2" (string) lanza /no soportada: "2"/', () => {
      expect(() =>
        normalizeFallbacks({ version: '2', roles: { reviewer: { primary: 'm1', fallbacks: [] } } })
      ).toThrow(/no soportada: "2"/);
    });

    it('version: null lanza /no soportada: null/', () => {
      expect(() =>
        normalizeFallbacks({ version: null, roles: { reviewer: { primary: 'm1', fallbacks: [] } } })
      ).toThrow(/no soportada: null/);
    });

    it('version: 0 lanza /no soportada: 0/', () => {
      expect(() =>
        normalizeFallbacks({ version: 0, roles: { reviewer: { primary: 'm1', fallbacks: [] } } })
      ).toThrow(/no soportada: 0/);
    });

    it('version ausente (v1 plano) es aceptado', () => {
      const v1 = {
        reviewer: ['opencode-go/beam-free#max'],
      };
      const result = normalizeFallbacks(v1);
      expect(result.reviewer).toEqual(['opencode-go/beam-free#max']);
    });
  });

  describe('normalizeFallbacks — estructura v2', () => {
    it('version: 2 sin roles lanza', () => {
      expect(() => normalizeFallbacks({ version: 2 })).toThrow(
        /Estructura de configuración de modelos no reconocida/
      );
    });

    it('version: 2 con roles: [] lanza', () => {
      expect(() => normalizeFallbacks({ version: 2, roles: [] })).toThrow(
        /Estructura de configuración de modelos no reconocida/
      );
    });

    it('v2 con primary duplicado en fallbacks lanza', () => {
      const v2 = {
        version: 2,
        roles: {
          reviewer: { primary: 'm1', fallbacks: ['m1', 'm2'] },
        },
      };
      expect(() => normalizeFallbacks(v2)).toThrow(
        /primary no debe repetirse en fallbacks/
      );
    });
  });

  describe('normalizeFallbacks — casos borde de entrada', () => {
    it('JSON inválido (string) lanza /no reconocida/', () => {
      expect(() => normalizeFallbacks('no-es-objeto')).toThrow(/no reconocida/);
    });

    it('null lanza /no reconocida/', () => {
      expect(() => normalizeFallbacks(null)).toThrow(/no reconocida/);
    });

    it('arreglo en raíz lanza /no reconocida/', () => {
      expect(() => normalizeFallbacks(['a', 'b'])).toThrow(/no reconocida/);
    });

    it('objeto vacío lanza /no reconocida/', () => {
      expect(() => normalizeFallbacks({})).toThrow(/no reconocida/);
    });
  });

  describe('normalizeFallbacks — archivo real (lectura de disco)', () => {
    it('archivo inexistente lanza', () => {
      const inexistente = path.resolve(__dirname, 'no-existe.json');
      expect(() => {
        const raw = fs.readJsonSync(inexistente);
        normalizeFallbacks(raw);
      }).toThrow();
    });

    it('archivo v2 válido devuelve Set de 10 roles con evaluator', () => {
      const raw = fs.readJsonSync(FALLBACKS_PATH);
      const normalizado = normalizeFallbacks(raw);
      const rolesSet = new Set(Object.keys(normalizado));
      expect(rolesSet.size).toBe(10);
      expect(rolesSet.has('evaluator')).toBe(true);
      expect(rolesSet.has('guardian')).toBe(true);
    });
  });
});
