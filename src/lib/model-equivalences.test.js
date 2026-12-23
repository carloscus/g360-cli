/**
 * @file model-equivalences.test.js
 * @description Tests para el catálogo de equivalencias de modelos (model-equivalences.json).
 */

import { describe, it, expect } from 'vitest';
import { loadEquivalences, normalizeEquivalences, VALID_TUIS, VALID_COST_TIERS } from './model-equivalences.js';

describe('model-equivalences — normalizeEquivalences', () => {
  it('normaliza un catálogo válido con varios roles y modelos', () => {
    const raw = {
      version: 1,
      roles: {
        architect: {
          models: [
            {
              canonical: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
              family: 'nemotron-3.5-super-vl-120b-a12b',
              costTier: 'paid',
              tui_ids: {
                opencode: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
                kilo: 'kilo/nvidia/nemotron-3.5-lightning:free',
              },
            },
            {
              canonical: 'nvidia/minimaxai/minimax-m3.1-flash#none',
              family: 'minimax-m3.1-flash',
              costTier: 'paid',
              tui_ids: {
                opencode: 'nvidia/minimaxai/minimax-m3.1-flash#none',
                kilo: 'kilo/kilo-auto/free',
              },
            },
          ],
        },
        evaluator: {
          models: [
            {
              canonical: 'opencode/qwen3.8-flash#xhigh',
              family: 'qwen3.8-flash',
              costTier: 'free',
              tui_ids: {
                opencode: 'opencode/qwen3.8-flash#xhigh',
                kilo: 'kilo/opencode/qwen3.8-flash:free',
              },
            },
          ],
        },
      },
    };
    const result = normalizeEquivalences(raw);
    expect(result.version).toBe(1);
    expect(result.roles.architect.length).toBe(2);
    expect(result.roles.architect[0].canonical).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
    expect(result.roles.evaluator[0].tui_ids.opencode).toBe('opencode/qwen3.8-flash#xhigh');
  });

  it('rechaza raíz no objeto', () => {
    expect(() => normalizeEquivalences(null)).toThrow(/estructura raíz no reconocida/);
    expect(() => normalizeEquivalences([])).toThrow(/estructura raíz no reconocida/);
    expect(() => normalizeEquivalences('texto')).toThrow(/estructura raíz no reconocida/);
  });

  it('rechaza versión distinta de 1', () => {
    const raw = { version: 2, roles: { architect: { models: [] } } };
    expect(() => normalizeEquivalences(raw)).toThrow(/versión no soportada/);
  });

  it('rechaza roles vacíos', () => {
    const raw = { version: 1, roles: {} };
    expect(() => normalizeEquivalences(raw)).toThrow(/al menos un rol/);
  });

  it('rechaza rol sin models o models vacío', () => {
    const raw = { version: 1, roles: { architect: {} } };
    expect(() => normalizeEquivalences(raw)).toThrow(/array 'models' no vacío/);
    const raw2 = { version: 1, roles: { architect: { models: [] } } };
    expect(() => normalizeEquivalences(raw2)).toThrow(/array 'models' no vacío/);
  });

  it('rechaza canonical duplicado dentro de un rol', () => {
    const raw = {
      version: 1,
      roles: {
        architect: {
          models: [
            {
              canonical: 'm#x',
              family: 'f',
              costTier: 'free',
              tui_ids: { opencode: 'm#x', kilo: 'k/m#x' },
            },
            {
              canonical: 'm#x',
              family: 'f',
              costTier: 'free',
              tui_ids: { opencode: 'm#x', kilo: 'k/m#x' },
            },
          ],
        },
      },
    };
    expect(() => normalizeEquivalences(raw)).toThrow(/canonical duplicado/);
  });

  it('rechaza costTier inválido', () => {
    const raw = {
      version: 1,
      roles: {
        architect: {
          models: [
            {
              canonical: 'm#x',
              family: 'f',
              costTier: 'gratis',
              tui_ids: { opencode: 'm#x', kilo: 'k/m#x' },
            },
          ],
        },
      },
    };
    expect(() => normalizeEquivalences(raw)).toThrow(/costTier/);
  });

  it('rechaza TUI no soportado en tui_ids', () => {
    const raw = {
      version: 1,
      roles: {
        architect: {
          models: [
            {
              canonical: 'm#x',
              family: 'f',
              costTier: 'free',
              tui_ids: { opencode: 'm#x', kilo: 'k/m#x', cursor: 'c/m#x' },
            },
          ],
        },
      },
    };
    expect(() => normalizeEquivalences(raw)).toThrow(/no soportado/);
  });
});

describe('model-equivalences — loadEquivalences con archivo real', () => {
  it('carga el archivo model-equivalences.json actual (10 roles)', () => {
    const result = loadEquivalences();
    expect(result.version).toBe(1);
    expect(Object.keys(result.roles)).toHaveLength(10);
    for (const rol of ['orchestrator', 'architect', 'reviewer', 'security-auditor', 'data-specialist', 'qa-specialist', 'proposer', 'evaluator', 'adversary', 'guardian']) {
      expect(result.roles).toHaveProperty(rol);
      expect(Array.isArray(result.roles[rol])).toBe(true);
      expect(result.roles[rol].length).toBeGreaterThan(0);
    }
  });

  it('guardian tiene 5 modelos con mapeos opencode+kilo', () => {
    const result = loadEquivalences();
    const models = result.roles.guardian;
    expect(models.length).toBe(5);
    expect(models[0].canonical).toBe('opencode-go/minimax-m3.1-flash#high');
    expect(models[0].family).toBe('minimax-m3.1-flash');
    expect(models[0].costTier).toBe('free');
    expect(models[0].tui_ids.opencode).toBe('opencode-go/minimax-m3.1-flash#high');
    expect(models[0].tui_ids.kilo).toBe('kilo/kilo-auto/free');
    expect(models[1].canonical).toBe('agnes/agnes-2.5-flash');
    expect(models[2].canonical).toBe('opencode/glm-5.3-flash#none');
    expect(models[3].canonical).toBe('nvidia/minimaxai/minimax-m3.1-flash#high');
    expect(models[4].canonical).toBe('openrouter/minimax/minimax-m3.1-flash#high');
  });

  it('cada modelo tiene canonical, family, costTier válido y tui_ids opencode+kilo', () => {
    const result = loadEquivalences();
    for (const [rol, models] of Object.entries(result.roles)) {
      for (const m of models) {
        expect(typeof m.canonical).toBe('string');
        expect(m.canonical.length).toBeGreaterThan(0);
        expect(typeof m.family).toBe('string');
        expect(m.family.length).toBeGreaterThan(0);
        expect(VALID_COST_TIERS.has(m.costTier)).toBe(true);
        expect(typeof m.tui_ids.opencode).toBe('string');
        expect(typeof m.tui_ids.kilo).toBe('string');
        expect(Object.keys(m.tui_ids).sort()).toEqual(['kilo', 'opencode']);
      }
    }
  });
});

describe('model-equivalences — constantes', () => {
  it('VALID_TUIS contiene opencode y kilo', () => {
    expect(VALID_TUIS.has('opencode')).toBe(true);
    expect(VALID_TUIS.has('kilo')).toBe(true);
    expect(VALID_TUIS.size).toBe(2);
  });

  it('VALID_COST_TIERS contiene free, paid y unknown', () => {
    expect(VALID_COST_TIERS.has('free')).toBe(true);
    expect(VALID_COST_TIERS.has('paid')).toBe(true);
    expect(VALID_COST_TIERS.has('unknown')).toBe(true);
    expect(VALID_COST_TIERS.size).toBe(3);
  });
});

describe('model-equivalences — mapModelForTui', () => {
  it('retorna el ID de modelo opencode del primer modelo de un rol', async () => {
    const { mapModelForTui } = await import('./model-equivalences.js');
    const id = mapModelForTui('architect', 'opencode');
    expect(typeof id).toBe('string');
    expect(id.length).toBeGreaterThan(0);
  });

  it('retorna null para rol inexistente', async () => {
    const { mapModelForTui } = await import('./model-equivalences.js');
    expect(mapModelForTui('rol-inexistente', 'opencode')).toBe(null);
  });

  it('lanza error para TUI no soportado', async () => {
    const { mapModelForTui } = await import('./model-equivalences.js');
    expect(() => mapModelForTui('architect', 'cursor')).toThrow(/no soportado/);
  });
});
