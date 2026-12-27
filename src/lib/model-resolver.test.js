/**
 * @file model-resolver.test.js
 * @description Tests para la cadena de fallback de modelos por rol.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { resolveModel, resolveModelForTui, getAllFallbacks, isModelValid, extractFamily, resetModelHistory, getModelHistory, resetTuiModelHistory, getTuiModelHistory } from './model-resolver.js';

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
      expect(resolveModel('reviewer')).toBe('opencode-go/glm-5.3#max');
    });

    it('retorna el primer modelo para qa-specialist', () => {
      expect(resolveModel('qa-specialist')).toBe('agnes/agnes-2.5-flash');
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
      expect(resolveModel('evaluator')).toBe('opencode-go/qwen3.8-flash#xhigh');
    });

    it('retorna el primer modelo para security-auditor', () => {
      expect(resolveModel('security-auditor')).toBe('opencode/deepseek-v4.1-flash-free#low');
    });

    it('retorna el primer modelo para data-specialist', () => {
      expect(resolveModel('data-specialist')).toBe('opencode/deepseek-v4.1-flash-free#low');
    });

    it('retorna el primer modelo para orchestrator', () => {
      expect(resolveModel('orchestrator')).toBe('opencode-go/glm-5.3-flash#high');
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
    expect(isModelValid('opencode/hy4-flash-free#high', 'quota')).toBe(true);
    expect(isModelValid('nvidia/nemotron#none', 'quota')).toBe(false);
  });

  it('expirado: acepta solo modelos sin proveedor (#none)', () => {
    expect(isModelValid('nvidia/nemotron#none', 'expirado')).toBe(true);
    expect(isModelValid('opencode/hy4-flash-free#high', 'expirado')).toBe(false);
  });

  it('credencial: acepta solo modelos sin proveedor (#none)', () => {
    expect(isModelValid('nvidia/nemotron#none', 'credencial')).toBe(true);
    expect(isModelValid('opencode/hy4-flash-free#high', 'credencial')).toBe(false);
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
    expect(segundo).toBe('opencode-go/deepseek-v4.1-flash#high');
  });

  it('tercera resolución llega al tercer modelo de architect (fallback 2, minimax)', () => {
    resolveModel('architect');
    resolveModel('architect');
    const tercero = resolveModel('architect');
    expect(tercero).toBe('opencode-go/minimax-m3.1-flash#high');
  });

  it('cuarta resolución avanza al cuarto modelo de architect (fallback 3, NVIDIA)', () => {
    resolveModel('architect');
    resolveModel('architect');
    resolveModel('architect');
    const cuarto = resolveModel('architect');
    expect(cuarto).toBe('nvidia/nvidia/nemotron-3.5-lightning-30b-a3b#high');
  });

  it('quinta resolución llega al último fallback de architect (OpenRouter)', () => {
    resolveModel('architect');
    resolveModel('architect');
    resolveModel('architect');
    resolveModel('architect');
    const quinto = resolveModel('architect');
    expect(quinto).toBe('openrouter/anthropic/claude-sonnet-5.6#high');
  });

  it('sexta resolución retorna null (sin más fallbacks)', () => {
    resolveModel('architect');
    resolveModel('architect');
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

  it('architect no cae en familia de reviewer cuando se excluye', () => {
    const modelo = resolveModel('architect', undefined, ['glm-5.3']);
    expect(modelo).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });

  it('architect salta fallbacks cuya familia esté excluida', () => {
    resetModelHistory();
    // excludedFamilies bloquea al primario (nemotron) → primer fallback válido
    const modelo = resolveModel('architect', undefined, ['nemotron-3.5-super-vl-120b-a12b']);
    expect(modelo).toBe('opencode-go/deepseek-v4.1-flash#high');
  });

  it('extractFamily extrae el segmento base correctamente', () => {
    expect(extractFamily('opencode/hy4-flash-free#high')).toBe('hy4-flash-free');
    expect(extractFamily('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none')).toBe('nemotron-3.5-super-vl-120b-a12b');
    expect(extractFamily(null)).toBe(null);
  });

  it('arquitect y reviewer no comparten familia en ninguna cadena (primario + fallbacks)', () => {
    const getFamilias = (rol) =>
      new Set(
        getAllFallbacks()[rol].map((m) => extractFamily(m)).filter(Boolean)
      );
    const architect = getFamilias('architect');
    const reviewer = getFamilias('reviewer');
    const interseccion = [...architect].filter((f) => reviewer.has(f));
    expect(interseccion).toEqual([]);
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
    expect(despues.get('reviewer')).toBe('opencode-go/glm-5.3#max');
    // Modificar la copia no debe afectar el original
    despues.set('reviewer', 'otro');
    expect(getModelHistory().get('reviewer')).toBe('opencode-go/glm-5.3#max');
  });
});

describe('model-resolver — casos borde de familia y fallbackReason', () => {
  beforeEach(() => {
    resetModelHistory();
  });

  it('resolveModel retorna null cuando todos los candidatos están excluidos por familia', () => {
    const modelo = resolveModel('security-auditor', undefined, ['deepseek-v4.1-flash-free', 'deepseek-v4.1-flash', 'minimax-m3.1-flash-free', 'hy4-flash-free', 'glm-5.3-flash', 'deepseek-v4.1-flash-1214']);
    expect(modelo).toBe(null);
  });

  it('resolveModel retorna null cuando todos los candidatos están excluidos por familia (data-specialist)', () => {
    const modelo = resolveModel('data-specialist', undefined, ['deepseek-v4.1-flash-free', 'deepseek-v4.1-flash', 'agnes-2.5-flash', 'glm-5.3-flash', 'deepseek-v4.1-flash-1214']);
    expect(modelo).toBe(null);
  });

  it('resolveModel ignora excludedFamilies que no coinciden con ninguna familia de la cadena', () => {
    const modelo = resolveModel('security-auditor', undefined, ['familia-inexistente']);
    expect(modelo).toBe('opencode/deepseek-v4.1-flash-free#low');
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

  it('qa-specialist con quota itera al segundo modelo sin reintentar el primero', () => {
    const primero = resolveModel('qa-specialist', 'quota');
    expect(primero).toBe('agnes/agnes-2.5-flash');
    const segundo = resolveModel('qa-specialist', 'quota');
    expect(segundo).toBe('opencode-go/minimax-m3.1-flash#high');
    expect(segundo).not.toBe(primero);
  });

  it('security-auditor con quota retorna el primer candidato con proveedor', () => {
    const modelo = resolveModel('security-auditor', 'quota');
    expect(modelo).toBe('opencode/deepseek-v4.1-flash-free#low');
  });

  it('proposer con expirado salta step-5-preview#medium (tiene proveedor) y retorna big-pickle#none', () => {
    const modelo = resolveModel('proposer', 'expirado');
    expect(modelo).toBe('opencode/big-pickle#none');
  });

  it('proposer con credencial retorna big-pickle#none (modelo sin proveedor válido para credencial)', () => {
    const modelo = resolveModel('proposer', 'credencial');
    expect(modelo).toBe('opencode/big-pickle#none');
  });

  it('resolveModel no reintenta el mismo modelo dos veces cuando hay más de un candidato', () => {
    resetModelHistory();
    const primero = resolveModel('reviewer');
    const segundo = resolveModel('reviewer');
    expect(primero).toBe('opencode-go/glm-5.3#max');
    expect(segundo).toBe('opencode-go/kimi-k3#max');
    expect(segundo).not.toBe(primero);
  });

  it('resolveModel con fallbackReason quota y excludedFamilies salta familia bloqueada', () => {
    resetModelHistory();
    const modelo = resolveModel('reviewer', 'quota', ['glm-5.3']);
    expect(modelo).toBe('opencode-go/kimi-k3#max');
  });

  it('resolveModel con fallbackReason quota y excludedFamilies que bloquean todo retorna null', () => {
    resetModelHistory();
    const modelo = resolveModel('reviewer', 'quota', ['glm-5.3', 'kimi-k3', 'agnes-2.5-flash', 'glm-5.3-flash', 'glm-5.4']);
    expect(modelo).toBe(null);
  });
});

describe('model-resolver — resolveModelForTui (equivalentes por TUI)', () => {
  beforeEach(() => {
    resetTuiModelHistory();
  });

  it('retorna el id opencode del primer modelo equivalente de architect', () => {
    const id = resolveModelForTui('architect', 'opencode');
    expect(typeof id).toBe('string');
    expect(id).toBe('nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none');
  });

  it('retorna el id kilo del primer modelo equivalente de architect', () => {
    const id = resolveModelForTui('architect', 'kilo');
    expect(typeof id).toBe('string');
    expect(id).toBe('kilo/nvidia/nemotron-3.5-lightning:free');
  });

  it('retorna null para rol inexistente', () => {
    expect(resolveModelForTui('rol-inexistente', 'opencode')).toBe(null);
  });

  it('avanza al siguiente equivalente en llamadas sucesivas (encadenamiento por TUI)', () => {
    const primero = resolveModelForTui('evaluator', 'opencode');
    const segundo = resolveModelForTui('evaluator', 'opencode');
    expect(primero).toBe('opencode-go/qwen3.8-flash#xhigh');
    expect(segundo).toBe('opencode-go/glm-5.4#max');
    expect(segundo).not.toBe(primero);
  });

  it('mantiene historial separado por par (rol, TUI)', () => {
    const opencode = resolveModelForTui('architect', 'opencode');
    const kilo = resolveModelForTui('architect', 'kilo');
    // El historial de opencode no avanza al pedir kilo
    const opencodeNuevo = resolveModelForTui('architect', 'opencode');
    expect(opencodeNuevo).not.toBe(opencode);
    expect(kilo).toBe('kilo/nvidia/nemotron-3.5-lightning:free');
  });

  it('retorna null cuando no hay más equivalentes para el TUI', () => {
    // security-auditor tiene 5 modelos: consumirlos todos
    resolveModelForTui('security-auditor', 'opencode');
    resolveModelForTui('security-auditor', 'opencode');
    resolveModelForTui('security-auditor', 'opencode');
    resolveModelForTui('security-auditor', 'opencode');
    resolveModelForTui('security-auditor', 'opencode');
    expect(resolveModelForTui('security-auditor', 'opencode')).toBe(null);
  });

  it('lanza error para TUI no soportado', () => {
    expect(() => resolveModelForTui('architect', 'cursor')).toThrow(/TUI 'cursor' no soportado/);
    expect(() => resolveModelForTui('architect', 'kilo')).not.toThrow();
  });

  it('getTuiModelHistory devuelve copia del mapa interno', () => {
    const antes = getTuiModelHistory();
    expect(antes).toEqual(new Map());
    resolveModelForTui('reviewer', 'opencode');
    const despues = getTuiModelHistory();
    expect(despues.has('reviewer|opencode')).toBe(true);
    despues.set('reviewer|opencode', 'otro');
    expect(getTuiModelHistory().get('reviewer|opencode')).toBe('opencode-go/glm-5.3#max');
  });
});
