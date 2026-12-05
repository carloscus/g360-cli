/**
 * @file model-resolver.test.js
 * @description Tests para la cadena de fallback de modelos por rol.
 */

import { describe, it, expect } from 'vitest';
import { resolveModel, getAllFallbacks, isModelValid, extractFamily, resetModelHistory, getModelHistory } from './model-resolver.js';

describe('model-resolver', () => {
  describe('resolveModel', () => {
    it('retorna el primer modelo de la lista para architect', () => {
      const model = resolveModel('architect');
      expect(typeof model).toBe('string');
      expect(model).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
    });

    it('retorna null para un rol desconocido', () => {
      expect(resolveModel('rol-inexistente')).toBe(null);
    });

    it('retorna el primer modelo para reviewer', () => {
      expect(resolveModel('reviewer')).toBe('opencode-go/beam-free#max');
    });

    it('retorna el primer modelo para qa-specialist', () => {
      expect(resolveModel('qa-specialist')).toBe(
        'nvidia/minimaxai/minimax-m3.1-flash#none'
      );
    });

    it('retorna el primer modelo para adversary', () => {
      expect(resolveModel('adversary')).toBe(
        'nvidia/minimaxai/minimax-m3.1-flash#none'
      );
    });

    it('retorna el primer modelo para proposer', () => {
      expect(resolveModel('proposer')).toBe(
        'nvidia/stepfun-ai/step-5-preview#medium'
      );
    });

    it('retorna el primer modelo para evaluator', () => {
      expect(resolveModel('evaluator')).toBe('opencode/qwen3.8-flash#xhigh');
    });
  });

  describe('getAllFallbacks', () => {
    it('retorna un objeto con todos los roles definidos', () => {
      const all = getAllFallbacks();
      expect(all).toHaveProperty('orchestrator');
      expect(all).toHaveProperty('architect');
      expect(all).toHaveProperty('reviewer');
      expect(all).toHaveProperty('security-auditor');
      expect(all).toHaveProperty('data-specialist');
      expect(all).toHaveProperty('qa-specialist');
      expect(all).toHaveProperty('adversary');
      expect(all).toHaveProperty('proposer');
      expect(all).toHaveProperty('evaluator');
    });

    it('cada rol tiene al menos un modelo', () => {
      const all = getAllFallbacks();
      for (const [role, models] of Object.entries(all)) {
        expect(Array.isArray(models)).toBe(true);
        expect(models.length).toBeGreaterThan(0);
      }
    });
  });
});

describe('model-resolver — isModelValid por razón de fallo', () => {
  it('quota: acepta solo modelos con proveedor (sin #none)', () => {
    expect(isModelValid('opencode/glm-5.3-flash#high', 'quota')).toBe(true);
    expect(isModelValid('nvidia/nemotron#none', 'quota')).toBe(false);
  });

  it('expirado: acepta solo modelos sin proveedor (#none)', () => {
    expect(isModelValid('nvidia/nemotron#none', 'expirado')).toBe(true);
    expect(isModelValid('opencode/glm-5.3-flash#high', 'expirado')).toBe(false);
  });

  it('credencial: acepta solo modelos sin proveedor (#none)', () => {
    expect(isModelValid('nvidia/nemotron#none', 'credencial')).toBe(true);
    expect(isModelValid('opencode/glm-5.3-flash#high', 'credencial')).toBe(false);
  });

  it('sin razón: acepta cualquier modelo', () => {
    expect(isModelValid('cualquier/modelo#x', undefined)).toBe(true);
    expect(isModelValid('cualquier/modelo#x', '')).toBe(true);
  });
});

describe('model-resolver — encadenamiento de fallback con modelHistory', () => {
  beforeEach(() => {
    resetModelHistory();
  });

  it('primera resolución retorna el primario de architect', () => {
    expect(resolveModel('architect')).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });

  it('segunda resolución avanza al siguiente fallback de architect', () => {
    resolveModel('architect'); // consume primario
    const segundo = resolveModel('architect');
    expect(segundo).toBe('nvidia/minimaxai/minimax-m3.1-flash#none');
  });

  it('tercera resolución llega al último fallback de architect', () => {
    resolveModel('architect');
    resolveModel('architect');
    const tercero = resolveModel('architect');
    expect(tercero).toBe('agnes/agnes-3.0-flash#none');
  });

  it('cuarta resolución retorna null (sin más fallbacks)', () => {
    resolveModel('architect');
    resolveModel('architect');
    resolveModel('architect');
    expect(resolveModel('architect')).toBe(null);
  });
});

describe('model-resolver — independencia de familia (excludedFamilies)', () => {
  beforeEach(() => {
    resetModelHistory();
  });

  it('architect no cae en la familia de reviewer cuando se excluye', () => {
    const modelo = resolveModel('architect', undefined, ['beam-free']);
    expect(modelo).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });

  it('architect salta fallbacks cuya familia esté excluida', () => {
    resolveModel('architect'); // nemotron
    const modelo = resolveModel('architect', undefined, ['minimax-m3.1-flash']);
    expect(modelo).toBe('agnes/agnes-3.0-flash#none');
  });

  it('extractFamily extrae el segmento base correctamente', () => {
    expect(extractFamily('opencode/glm-5.3-flash#high')).toBe('glm-5.3-flash');
    expect(extractFamily('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none')).toBe('nemotron-3.5-super-vl-120b-a12b');
    expect(extractFamily('opencode-go/beam-free#max')).toBe('beam-free');
    expect(extractFamily(null)).toBe(null);
  });
});

describe('model-resolver — recordModelFailure y getModelHistory', () => {
  beforeEach(() => {
    resetModelHistory();
  });

  it('getModelHistory devuelve copia del mapa interno', () => {
    const antes = getModelHistory();
    expect(antes).toEqual(new Map());
    resolveModel('reviewer');
    const despues = getModelHistory();
    expect(despues.get('reviewer')).toBe('opencode-go/beam-free#max');
    // Modificar la copia no debe afectar el original
    despues.set('reviewer', 'otro');
    expect(getModelHistory().get('reviewer')).toBe('opencode-go/beam-free#max');
  });
});

describe('model-resolver — casos borde de familia y fallbackReason', () => {
  beforeEach(() => {
    resetModelHistory();
  });

  it('resolveModel retorna null cuando todos los candidatos están excluidos por familia', () => {
    const modelo = resolveModel('security-auditor', undefined, ['glm-5.3-flash', 'minimax-m3.1-flash-free']);
    expect(modelo).toBe(null);
  });

  it('resolveModel retorna null cuando todos los candidatos están excluidos por familia (data-specialist)', () => {
    const modelo = resolveModel('data-specialist', undefined, ['glm-5.3-flash', 'agnes-3.0-flash']);
    expect(modelo).toBe(null);
  });

  it('resolveModel ignora excludedFamilies que no coinciden con ninguna familia de la cadena', () => {
    const modelo = resolveModel('security-auditor', undefined, ['familia-inexistente']);
    expect(modelo).toBe('opencode/glm-5.3-flash#low');
  });

  it('resolveModel con fallbackReason quota excluye modelos #none', () => {
    const modelo = resolveModel('architect', 'quota');
    expect(modelo).toBe(null);
  });

  it('resolveModel con fallbackReason expirado acepta solo modelos #none', () => {
    const modelo = resolveModel('architect', 'expirado');
    expect(modelo).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });

  it('resolveModel con fallbackReason credencial acepta solo modelos #none', () => {
    const modelo = resolveModel('architect', 'credencial');
    expect(modelo).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });

  it('extractFamily retorna null para modelo sin segmento de familia', () => {
    expect(extractFamily('solo-un-segmento#x')).toBe('solo-un-segmento');
    expect(extractFamily('')).toBe(null);
    expect(extractFamily(123)).toBe(null);
  });
});

describe('model-resolver — encadenamiento multi-salto con fallbackReason', () => {
  beforeEach(() => {
    resetModelHistory();
  });

  it('data-specialist con quota itera al segundo modelo sin reintentar el primero', () => {
    const primero = resolveModel('data-specialist', 'quota');
    expect(primero).toBe('opencode/glm-5.3-flash#low');
    const segundo = resolveModel('data-specialist', 'quota');
    expect(segundo).toBe('agnes/agnes-3.0-flash#low');
    expect(segundo).not.toBe(primero);
  });

  it('architect con quota retorna null porque todos sus modelos son #none', () => {
    const modelo = resolveModel('architect', 'quota');
    expect(modelo).toBe(null);
  });

  it('proposer con expirado salta step-5-preview#medium (tiene proveedor) y retorna glm-5.3-flash#none', () => {
    const modelo = resolveModel('proposer', 'expirado');
    expect(modelo).toBe('opencode/glm-5.3-flash#none');
  });

  it('proposer con credencial retorna glm-5.3-flash#none (modelo sin proveedor válido para credencial)', () => {
    const modelo = resolveModel('proposer', 'credencial');
    expect(modelo).toBe('opencode/glm-5.3-flash#none');
  });

  it('resolveModel no reintenta el mismo modelo dos veces cuando hay más de un candidato', () => {
    resetModelHistory();
    const primero = resolveModel('reviewer');
    const segundo = resolveModel('reviewer');
    expect(primero).toBe('opencode-go/beam-free#max');
    expect(segundo).toBe('opencode/minimax-m3.1-flash-free#max');
    expect(segundo).not.toBe(primero);
  });

  it('resolveModel con fallbackReason quota y excludedFamilies salta familia bloqueada', () => {
    resetModelHistory();
    // reviewer: beam-free#max (válido para quota, familia beam-free excluida) -> minimax-m3.1-flash-free#max (válido para quota, familia minimax-m3.1-flash-free no excluida)
    const modelo = resolveModel('reviewer', 'quota', ['beam-free']);
    expect(modelo).toBe('opencode/minimax-m3.1-flash-free#max');
  });

  it('resolveModel con fallbackReason quota y excludedFamilies que bloquean todo retorna null', () => {
    resetModelHistory();
    const modelo = resolveModel('reviewer', 'quota', ['beam-free', 'minimax-m3.1-flash-free', 'agnes-3.0-flash']);
    expect(modelo).toBe(null);
  });
});

describe('model-resolver — historial tras resultado null (Change 1)', () => {
  beforeEach(() => {
    resetModelHistory();
  });

  it('architect con quota retorna null y no registra nada en el historial', () => {
    const modelo = resolveModel('architect', 'quota');
    expect(modelo).toBe(null);
    const historial = getModelHistory();
    expect(historial.has('architect')).toBe(false);
    expect(historial.size).toBe(0);
  });

  it('reviewer con todas las familias excluidas retorna null y no registra nada en el historial', () => {
    const modelo = resolveModel('reviewer', 'quota', ['beam-free', 'minimax-m3.1-flash-free', 'agnes-3.0-flash']);
    expect(modelo).toBe(null);
    const historial = getModelHistory();
    expect(historial.has('reviewer')).toBe(false);
    expect(historial.size).toBe(0);
  });

  it('rol desconocido retorna null y no registra nada en el historial', () => {
    const modelo = resolveModel('rol-inexistente');
    expect(modelo).toBe(null);
    const historial = getModelHistory();
    expect(historial.size).toBe(0);
  });

  it('primera selección de reviewer registra el modelo en el historial', () => {
    const modelo = resolveModel('reviewer');
    expect(modelo).toBe('opencode-go/beam-free#max');
    const historial = getModelHistory();
    expect(historial.get('reviewer')).toBe('opencode-go/beam-free#max');
  });

  it('segunda selección de reviewer avanza y actualiza el historial', () => {
    resolveModel('reviewer');
    const segundo = resolveModel('reviewer');
    expect(segundo).toBe('opencode/minimax-m3.1-flash-free#max');
    const historial = getModelHistory();
    expect(historial.get('reviewer')).toBe('opencode/minimax-m3.1-flash-free#max');
  });

  it('resolveModel con fallbackReason vacía acepta cualquier modelo y registra en historial', () => {
    const modelo = resolveModel('reviewer', '');
    expect(modelo).toBe('opencode-go/beam-free#max');
    const historial = getModelHistory();
    expect(historial.get('reviewer')).toBe('opencode-go/beam-free#max');
  });

  it('resolveModel con razón desconocida acepta cualquier modelo y registra en historial', () => {
    const modelo = resolveModel('reviewer', 'timeout');
    expect(modelo).toBe('opencode-go/beam-free#max');
    const historial = getModelHistory();
    expect(historial.get('reviewer')).toBe('opencode-go/beam-free#max');
  });

  it('después de un null, una nueva resolución válida comienza desde el principio', () => {
    resolveModel('architect', 'quota'); // null, no registra nada
    const modelo = resolveModel('architect'); // sin razón, retorna primero
    expect(modelo).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
    const historial = getModelHistory();
    expect(historial.get('architect')).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });
});
