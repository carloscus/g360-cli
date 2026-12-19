/**
 * @file prompt-sync.test.js
 * @description Verifica que los 9 cuerpos de prompt estén sincronizados con los
 * agentes declarados en setup.js (OpenCode y Kilo).
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import { listPromptRoles, loadPromptBody } from './prompt-catalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SETUP_SRC = path.join(__dirname, '..', 'commands', 'setup.js');

const rolesEsperados = [
  'orchestrator',
  'architect',
  'reviewer',
  'security-auditor',
  'data-specialist',
  'qa-specialist',
  'proposer',
  'evaluator',
  'adversary',
];

describe('prompt-sync — bodies vs agentes de setup.js', () => {
  it('los 9 bodies de prompt coinciden con los 9 roles esperados', () => {
    const bodies = listPromptRoles();
    expect(bodies.length).toBe(9);
    for (const rol of rolesEsperados) {
      expect(bodies).toContain(rol);
    }
  });

  it('cada body puede cargarse y no está vacío', () => {
    for (const rol of rolesEsperados) {
      const body = loadPromptBody(rol);
      expect(typeof body).toBe('string');
      expect(body.trim().length).toBeGreaterThan(0);
    }
  });

  it('setup.js declara los 9 agentes en DEFAULT_OPENCODE_CONFIG', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    for (const rol of rolesEsperados) {
      // En OpenCode config las claves pueden ir con o sin comillas simples
      expect(src).toMatch(new RegExp(`    ['"]?${rol.replace(/[.*+?^${}()|[\]\\]/g, '\\\\$&')}['"]?\\s*: \\{`));
    }
  });

  it('setup.js declara los 9 agentes en DEFAULT_KILO_CONFIG', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    for (const rol of rolesEsperados) {
      expect(src).toContain(`'g360-${rol}': {`);
    }
  });
});
