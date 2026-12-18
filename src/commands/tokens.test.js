/**
 * @file tokens.test.js
 * @description Tests para el comando tokens (incluye --check y --json).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';
import { tokens } from './tokens.js';
import { writeTokens } from '../lib/token-generator.js';

const CLI = path.resolve(__dirname, '../../src/cli.js');

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-tokens-cmd-'));
});

afterEach(() => {
  fs.removeSync(tmpDir);
});

function makeWebProject(skill = 'moderno') {
  fs.writeFileSync(path.join(tmpDir, 'package.json'), '{}');
  fs.writeFileSync(
    path.join(tmpDir, 'skill.json'),
    JSON.stringify({ skill, accentFamily: 'emerald' })
  );
}

describe('tokens command', () => {
  it('should export tokens function', async () => {
    const mod = await import('./tokens.js');
    expect(mod).toHaveProperty('tokens');
    expect(typeof mod.tokens).toBe('function');
  });

  it('should accept options parameter', async () => {
    const { tokens: tokensFn } = await import('./tokens.js');
    expect(tokensFn.length).toBe(1);
  });

  describe('--check', () => {
    it('retorna exit 0 cuando los tokens están sincronizados', async () => {
      makeWebProject();
      writeTokens(tmpDir, { skill: 'moderno' });

      const code = await tokens(tmpDir, { check: true, skill: 'moderno' });

      expect(code).toBe(0);
    });

    it('retorna exit 1 cuando hay drift', async () => {
      makeWebProject();
      writeTokens(tmpDir, { skill: 'moderno' });

      const cssPath = path.join(tmpDir, 'src/styles/g360-tokens.css');
      const original = fs.readFileSync(cssPath, 'utf8');
      const modified = original.replace(/--g360-accent: #00d084;/g, '--g360-accent: #ff0000;');
      fs.writeFileSync(cssPath, modified, 'utf8');

      const code = await tokens(tmpDir, { check: true, skill: 'moderno' });

      expect(code).toBe(1);
    });

    it('retorna exit 2 para skill desconocido (error de resolución)', async () => {
      makeWebProject();
      writeTokens(tmpDir, { skill: 'moderno' });

      const code = await tokens(tmpDir, { check: true, skill: 'no-existe' });

      expect(code).toBe(2);
    });

    it('--json devuelve JSON parseable con ok/drift/errors', async () => {
      makeWebProject();
      writeTokens(tmpDir, { skill: 'moderno' });

      const cssPath = path.join(tmpDir, 'src/styles/g360-tokens.css');
      const original = fs.readFileSync(cssPath, 'utf8');
      const modified = original.replace(/--g360-accent: #00d084;/g, '--g360-accent: #ff0000;');
      fs.writeFileSync(cssPath, modified, 'utf8');

      let output = '';
      try {
        output = execSync(`node "${CLI}" tokens "${tmpDir}" --check --json --skill moderno`, {
          encoding: 'utf8',
          windowsHide: true
        });
      } catch (err) {
        output = typeof err.stdout === 'string' ? err.stdout : err.stdout.toString('utf8');
      }

      const lines = output.split('\n');
      const start = lines.findIndex((line) => line.trim().startsWith('{'));
      const end = lines.lastIndexOf(lines.slice(start).findLast((line) => line.trim().endsWith('}')));
      const jsonText = lines.slice(start, end + 1).join('\n');
      const parsed = JSON.parse(jsonText);
      expect(parsed).toHaveProperty('ok');
      expect(parsed).toHaveProperty('drift');
      expect(parsed).toHaveProperty('errors');
      expect(parsed.ok).toBe(false);
    });
  });

  it('sin --check, comportamiento actual intacto (escribe archivos)', async () => {
    makeWebProject();

    const code = await tokens(tmpDir, { skill: 'moderno' });

    expect(fs.existsSync(path.join(tmpDir, 'src/styles/g360-tokens.css'))).toBe(true);
    expect(code).toBeUndefined();
  });
});
