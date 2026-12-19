/**
 * @file model-sync.test.js
 * @description Verifica que el `model:` del frontmatter de cada agente en
 * src/assets/harness/opencode/agents/*.md coincida con el modelo primario
 * (primera entrada) de model-fallbacks.json. Detecta deriva silenciosa entre
 * la configuración de modelos y los assets instalados.
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { getAllFallbacks } from './model-resolver.js';

const AGENTS_DIR = path.resolve(
  __dirname,
  '..',
  'assets',
  'harness',
  'opencode',
  'agents'
);
const FALLBACKS_PATH = path.resolve(
  __dirname,
  '..',
  'assets',
  'config',
  'model-fallbacks.json'
);

function extraerModeloFrontmatter(contenido) {
  const match = contenido.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return null;
  const bloque = match[1];
  const lineaModelo = bloque.split('\n').find((l) => l.trim().startsWith('model:'));
  if (!lineaModelo) return null;
  return lineaModelo.replace(/^model:\s*/, '').trim();
}

describe('model-sync — frontmatter de agentes vs model-fallbacks.json', () => {
  const fallbacks = getAllFallbacks();
  const archivos = fs.readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.md'));

  it('cada agente tiene un archivo .md correspondiente', () => {
    for (const role of Object.keys(fallbacks)) {
      expect(fs.existsSync(path.join(AGENTS_DIR, `${role}.md`))).toBe(true);
    }
  });

  it('el model: del frontmatter coincide con el primario de model-fallbacks.json', () => {
    for (const archivo of archivos) {
      const role = archivo.replace('.md', '');
      if (!(role in fallbacks)) continue;

      const contenido = fs.readFileSync(path.join(AGENTS_DIR, archivo), 'utf8');
      const modeloFrontmatter = extraerModeloFrontmatter(contenido);
      const modeloEsperado = fallbacks[role][0];

      expect(modeloFrontmatter).not.toBeNull();
      expect(modeloFrontmatter).toBe(modeloEsperado);
    }
  });

  it('no hay agentes .md sin rol en model-fallbacks.json', () => {
    for (const archivo of archivos) {
      const role = archivo.replace('.md', '');
      expect(role in fallbacks).toBe(true);
    }
  });
});