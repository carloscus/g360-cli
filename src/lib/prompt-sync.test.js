/**
 * @file prompt-sync.test.js
 * @description Verifica que los 10 cuerpos de prompt estén sincronizados con los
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
  'guardian',
];

describe('prompt-sync — bodies vs agentes de setup.js', () => {
  it('los 10 bodies de prompt coinciden con los 10 roles esperados', () => {
    const bodies = listPromptRoles();
    expect(bodies.length).toBe(10);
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

  it('cada body coincide con el cuerpo de su agente .md', () => {
    const AGENTS_DIR = path.join(__dirname, '..', 'assets', 'harness', 'opencode', 'agents');
    for (const rol of rolesEsperados) {
      const md = fs.readFileSync(path.join(AGENTS_DIR, `${rol}.md`), 'utf8');
      const closeIdx = md.indexOf('\n---');
      let mdBody = md.slice(closeIdx + 4);
      mdBody = mdBody.replace(/^\n+/, '').replace(/\r\n/g, '\n');
      const body = loadPromptBody(rol).replace(/\r\n/g, '\n');
      expect(body).toBe(mdBody);
    }
  });

  it('setup.js declara los 10 agentes en DEFAULT_OPENCODE_CONFIG', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    for (const rol of rolesEsperados) {
      // En OpenCode config las claves pueden ir con o sin comillas simples
      expect(src).toMatch(new RegExp(`    ['"]?${rol.replace(/[.*+?^${}()|[\]\\]/g, '\\\\$&')}['"]?\\s*: \\{`));
    }
  });

  it('setup.js declara los 10 agentes en DEFAULT_KILO_CONFIG', () => {
    const src = fs.readFileSync(SETUP_SRC, 'utf8');
    for (const rol of rolesEsperados) {
      expect(src).toContain(`'g360-${rol}': {`);
    }
  });
});
