/**
 * @file prompt-catalog.test.js
 * @description Tests para el catálogo de cuerpos de prompt canónicos (roles).
 */

import { describe, it, expect } from 'vitest';
import path from 'path';
import { listPromptRoles, loadPromptBody, PROMPTS_DIR } from './prompt-catalog.js';

describe('prompt-catalog — listPromptRoles', () => {
  it('retorna exactamente 10 roles ordenados alfabéticamente', () => {
    const roles = listPromptRoles();
    expect(roles.length).toBe(10);
    expect(roles).toEqual([
      'adversary',
      'architect',
      'data-specialist',
      'evaluator',
      'guardian',
      'orchestrator',
      'proposer',
      'qa-specialist',
      'reviewer',
      'security-auditor',
    ]);
  });

  it('PROMPTS_DIR apunta al directorio de contracts de prompts', () => {
    expect(PROMPTS_DIR).toContain(path.join('assets', 'contract', 'prompts'));
  });
});

describe('prompt-catalog — loadPromptBody', () => {
  it('carga el cuerpo no vacio de cada rol', () => {
    const roles = listPromptRoles();
    for (const role of roles) {
      const body = loadPromptBody(role);
      expect(typeof body).toBe('string');
      expect(body.trim().length).toBeGreaterThan(0);
    }
  });

  it('el cuerpo no comienza con frontmatter YAML (---)', () => {
    const roles = listPromptRoles();
    for (const role of roles) {
      const body = loadPromptBody(role);
      const firstLine = body.split('\n')[0] || '';
      expect(firstLine).not.toMatch(/^---\s*$/);
    }
  });

  it('lanza error accionable para rol inexistente', () => {
    expect(() => loadPromptBody('rol-inexistente')).toThrow(/no se encontró el cuerpo canónico/);
  });

  it('lanza error accionable para rol vacio', () => {
    expect(() => loadPromptBody('')).toThrow(/se requiere un rol válido/);
    expect(() => loadPromptBody('   ')).toThrow(/se requiere un rol válido/);
  });
});
