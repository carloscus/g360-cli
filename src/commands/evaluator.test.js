/**
 * @file evaluator.test.js
 * @description Tests para el comando evaluator
 */

import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { resolveModel } from '../lib/model-resolver.js';

vi.mock('../lib/model-resolver.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    resolveModel: vi.fn(actual.resolveModel),
  };
});

let dir;

beforeEach(() => {
  vi.clearAllMocks();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evaluator-test-'));
});

afterEach(() => {
  fs.removeSync(dir);
});

function testProposalsPath(name) {
  return path.join(dir, name);
}

describe('evaluator command', () => {
  it('should export evaluator function', async () => {
    const mod = await import('../commands/evaluator.js');
    expect(mod).toHaveProperty('evaluator');
    expect(typeof mod.evaluator).toBe('function');
  });

  it('should accept options parameter', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    expect(evaluator.length).toBe(1);
  });

  it('should handle --dry-run option', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    await expect(evaluator({ dryRun: true })).resolves.not.toThrow();
  });

  it('should handle --proposals option with valid JSON', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [
      { role: 'analyst', model: 'claude-3-opus-20240229', confidence: 0.95 },
    ];
    fs.writeJsonSync(testProposalsPath('test-proposals.json'), testProposals);
    try {
      await evaluator({ proposals: testProposalsPath('test-proposals.json') });
    } finally {
      fs.removeSync(testProposalsPath('test-proposals.json'));
    }
  });
});

describe('Evaluator validation - missing required fields', () => {
  it('debe rechazar propuesta sin campo role', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [{ model: 'test-model', confidence: 0.5 }];
    fs.writeJsonSync(testProposalsPath('test-missing-role.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-missing-role.json'),
        dryRun: true,
      });
      expect(result.validationErrors).toBeDefined();
      expect(result.validationErrors.length).toBeGreaterThan(0);
      expect(result.acceptedModel).toBeNull();
    } finally {
      fs.removeSync(testProposalsPath('test-missing-role.json'));
    }
  });

  it('debe rechazar propuesta sin campo model', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [{ role: 'test', confidence: 0.5 }];
    fs.writeJsonSync(testProposalsPath('test-missing-model.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-missing-model.json'),
        dryRun: true,
      });
      expect(result.validationErrors).toBeDefined();
      expect(result.validationErrors.length).toBeGreaterThan(0);
      expect(result.acceptedModel).toBeNull();
    } finally {
      fs.removeSync(testProposalsPath('test-missing-model.json'));
    }
  });

  it('debe rechazar propuesta sin campo confidence', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [{ role: 'test', model: 'test-model' }];
    fs.writeJsonSync(
      testProposalsPath('test-missing-confidence.json'),
      testProposals
    );
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-missing-confidence.json'),
        dryRun: true,
      });
      expect(result.validationErrors).toBeDefined();
      expect(result.validationErrors.length).toBeGreaterThan(0);
      expect(result.details.allScores.length).toBe(0);
    } finally {
      fs.removeSync(testProposalsPath('test-missing-confidence.json'));
    }
  });
});

describe('Evaluator validation - invalid model format', () => {
  it('debe rechazar modelo con formato inválido (vacío)', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [{ role: 'test', model: '', confidence: 0.5 }];
    fs.writeJsonSync(testProposalsPath('test-empty-model.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-empty-model.json'),
        dryRun: true,
      });
      expect(result.validationErrors).toBeDefined();
      expect(result.validationErrors.length).toBeGreaterThan(0);
      expect(result.acceptedModel).toBeNull();
    } finally {
      fs.removeSync(testProposalsPath('test-empty-model.json'));
    }
  });

  it('debe rechazar modelo con formato inválido (sin hash)', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [
      { role: 'test', model: 'invalid-model-format', confidence: 0.5 },
    ];
    fs.writeJsonSync(
      testProposalsPath('test-invalid-model-format.json'),
      testProposals
    );
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-invalid-model-format.json'),
        dryRun: true,
      });
      expect(result.validationErrors).toBeDefined();
      expect(result.validationErrors.length).toBeGreaterThan(0);
    } finally {
      fs.removeSync(testProposalsPath('test-invalid-model-format.json'));
    }
  });
});

describe('Evaluator single proposal', () => {
  it('debe manejar una sola proposal válida sin errores', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [
      {
        role: 'architect',
        model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
        confidence: 0.9,
        riskLevel: 'medium',
      },
    ];
    fs.writeJsonSync(testProposalsPath('test-single-proposal.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-single-proposal.json'),
        dryRun: true,
      });
      expect(result).toBeDefined();
      expect(result.totalProposals).toBe(1);
      expect(result.acceptedModel).not.toBeNull();
    } finally {
      fs.removeSync(testProposalsPath('test-single-proposal.json'));
    }
  });
});

describe('Evaluator compatibility - model-fallbacks.json', () => {
  it('debe trabajar con roles definidos en model-fallbacks.json', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [
      { role: 'orchestrator', model: 'opencode-go/glm-5.3-flash#high', confidence: 0.95 },
      { role: 'reviewer', model: 'opencode-go/beam-free#max', confidence: 0.9 },
    ];
    fs.writeJsonSync(testProposalsPath('test-fallbacks-compat.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-fallbacks-compat.json'),
        dryRun: true,
      });
      expect(result.validationErrors).toBeDefined();
      expect(result.acceptedModel).not.toBeNull();
    } finally {
      fs.removeSync(testProposalsPath('test-fallbacks-compat.json'));
    }
  });

  it('debe rechazar role no definido en el config', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [{ role: 'non-existent-role', model: 'some-model', confidence: 0.5 }];
    fs.writeJsonSync(testProposalsPath('test-invalid-role.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-invalid-role.json'),
        dryRun: true,
      });
      expect(result.validationErrors).toBeDefined();
      expect(result.validationErrors.length).toBeGreaterThan(0);
    } finally {
      fs.removeSync(testProposalsPath('test-invalid-role.json'));
    }
  });
});

describe('Evaluator integration - invalid proposals excluded from analysis', () => {
  it('propuestas inválidas deben excluirse de contradicciones pero permanecer en validationErrors', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [
      {
        role: 'architect',
        model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
        confidence: 0.9,
        riskLevel: 'high',
      },
      { model: 'invalid', confidence: 0.5 },
      {
        role: 'architect',
        model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
        confidence: 0.8,
        riskLevel: 'high',
      },
    ];
    fs.writeJsonSync(
      testProposalsPath('test-excluded-invalid.json'),
      testProposals
    );
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-excluded-invalid.json'),
        dryRun: true,
      });
      expect(result.validationErrors).toBeDefined();
      expect(result.validationErrors.length).toBeGreaterThan(0);
      expect(result.contradictions).toBeDefined();
      expect(
        result.contradictions.some((c) => c.type === 'multiple-high-risk')
      ).toBe(true);
    } finally {
      fs.removeSync(testProposalsPath('test-excluded-invalid.json'));
    }
  });

  it('score total debe basarse solo en propuestas válidas', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [
      {
        role: 'architect',
        model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
        confidence: 0.9,
        riskLevel: 'medium',
      },
      { role: 'architect', model: 'invalid-model', confidence: 0.99, riskLevel: 'high' },
    ];
    fs.writeJsonSync(testProposalsPath('test-score-valid-only.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-score-valid-only.json'),
        dryRun: true,
      });
      expect(result.totalProposals).toBe(1);
      expect(result.details.allScores.length).toBe(1);
      expect(result.details.allScores[0].role).toBe('architect');
    } finally {
      fs.removeSync(testProposalsPath('test-score-valid-only.json'));
    }
  });
});

describe('Evaluator contradictions - model diversity same role', () => {
  it('debe detectar diversidad de modelo en mismo role', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [
      { role: 'reviewer', model: 'opencode-go/beam-free#max', confidence: 0.9 },
      { role: 'reviewer', model: 'nvidia/nvidia/nemotron#max', confidence: 0.8 },
    ];
    fs.writeJsonSync(testProposalsPath('test-model-diversity.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-model-diversity.json'),
        dryRun: true,
      });
      expect(result.contradictions).toBeDefined();
      const hasDiversityContradiction = result.contradictions.some(
        (c) => c.type === 'model-diversity-same-role'
      );
      expect(hasDiversityContradiction).toBe(true);
    } finally {
      fs.removeSync(testProposalsPath('test-model-diversity.json'));
    }
  });
});

describe('Evaluator contradictions - multiple high risk', () => {
  it('debe detectar múltiples propuestas de riesgo alto', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [
      {
        role: 'architect',
        model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
        confidence: 0.9,
        riskLevel: 'high',
      },
      {
        role: 'architect',
        model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none',
        confidence: 0.8,
        riskLevel: 'high',
      },
    ];
    fs.writeJsonSync(testProposalsPath('test-multiple-high-risk.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-multiple-high-risk.json'),
        dryRun: true,
      });
      expect(result.contradictions.some((c) => c.type === 'multiple-high-risk')).toBe(true);
    } finally {
      fs.removeSync(testProposalsPath('test-multiple-high-risk.json'));
    }
  });

describe('A evaluator --use-model-resolver', () => {
  it('evaluator() with no args does not throw TypeError for undefined options', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const originalCwd = process.cwd();
    try {
      process.chdir(dir);
      const result = await evaluator();
      expect(result).toBeDefined();
      expect(result.status).toBe('INSUFFICIENT_DATA');
      expect(result.totalProposals).toBe(0);
    } finally {
      process.chdir(originalCwd);
    }
  });

  it('activates resolver when useModelResolver is true and includes modelResolution', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [
      { role: 'architect', model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none', confidence: 0.9, riskLevel: 'medium' },
      { role: 'reviewer', model: 'opencode-go/beam-free#max', confidence: 0.8, riskLevel: 'low' },
    ];
    fs.writeJsonSync(testProposalsPath('test-h3-resolver.json'), testProposals);
    try {
      const result = await evaluator({
        proposals: testProposalsPath('test-h3-resolver.json'),
        dryRun: true,
        useModelResolver: true,
      });

      expect(resolveModel).toHaveBeenCalledWith('architect');
      expect(resolveModel).toHaveBeenCalledWith('reviewer');
      expect(result.modelResolution).toBeDefined();
      expect(result.modelResolution.architect).toBeDefined();
      expect(typeof result.modelResolution.architect).toBe('string');
      expect(result.modelResolution.reviewer).toBeDefined();
      expect(typeof result.modelResolution.reviewer).toBe('string');
    } finally {
      fs.removeSync(testProposalsPath('test-h3-resolver.json'));
    }
  });

  it('does not activate resolver by default (modelResolution absent)', async () => {
    const { evaluator } = await import('../commands/evaluator.js');
    const testProposals = [{ role: 'architect', model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none', confidence: 0.9, riskLevel: 'medium' }];
    fs.writeJsonSync(testProposalsPath('test-h3-default.json'), testProposals);
    try {
      const result = await evaluator({ proposals: testProposalsPath('test-h3-default.json'), dryRun: true });

      expect(resolveModel).not.toHaveBeenCalled();
      expect(result.modelResolution).toBeUndefined();
    } finally {
      fs.removeSync(testProposalsPath('test-h3-default.json'));
    }
  });
});
});
