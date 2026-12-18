import fs from 'fs-extra';
import path from 'path';
import {
  resolveTokens,
  TOKEN_TARGETS,
  PYTHON_UI_THEME,
  detectTokenTargets,
  detectTailwindVersion,
  renderCss,
  renderPython,
  renderGo,
  renderRust,
  renderJson,
  renderTailwindTheme,
  renderPythonUiTheme
} from './token-generator.js';

/**
 * Verifica que los archivos de tokens de un proyecto estén sincronizados con
 * la configuración efectiva, sin escribir nada.
 *
 * Resuelve la config efectiva igual que `writeTokens` (dry-run), re-renderiza
 * cada target de `TOKEN_TARGETS` y compara byte-a-byte contra el archivo
 * existente (CRLF → LF normalizado). Distingue error de resolución
 * (config/skill inválido) de drift (archivo desactualizado).
 *
 * @param {string} projectDir - Directorio del proyecto
 * @param {Object} [opts] - Opciones
 * @param {string} [opts.skill] - Skill a aplicar (default: el del proyecto)
 * @param {string} [opts.accentFamily] - Familia de acento a forzar
 * @param {Object} [opts.colors] - Paleta propia del proyecto
 * @param {Object} [opts.config] - Config de diseño precargada (inyectable)
 * @returns {{ok: boolean, drift: Array<{stack, file, path, lines: number[]}>, errors: Array<{stack?, file, message}>}}
 */
export async function checkTokens(projectDir, opts = {}) {
  const result = { ok: true, drift: [], errors: [] };

  let tokens;
  try {
    tokens = resolveTokens(opts);
  } catch (error) {
    result.ok = false;
    result.errors.push({ message: error.message });
    return result;
  }

  const targets = detectTokenTargets(projectDir);
  const renderers = {
    web: renderCss,
    python: renderPython,
    go: renderGo,
    rust: renderRust,
    json: renderJson
  };

  const checkFile = (stack, file, expected) => {
    const filePath = path.join(projectDir, file);
    let actual;
    try {
      actual = fs.readFileSync(filePath, 'utf8');
    } catch {
      result.ok = false;
      result.drift.push({
        stack,
        file,
        path: filePath,
        lines: [],
        missing: true
      });
      return;
    }

    // Normaliza CRLF → LF para comparar byte-a-byte sin depender del SO.
    const expectedNorm = expected.replace(/\r\n/g, '\n');
    const actualNorm = actual.replace(/\r\n/g, '\n');

    if (expectedNorm !== actualNorm) {
      result.ok = false;
      const expectedLines = expectedNorm.split('\n');
      const actualLines = actualNorm.split('\n');
      const differingLines = [];

      for (let i = 0; i < Math.max(expectedLines.length, actualLines.length); i++) {
        if (expectedLines[i] !== actualLines[i]) differingLines.push(i + 1);
      }

      result.drift.push({
        stack,
        file,
        path: filePath,
        lines: differingLines
      });
    }
  };

  for (const target of targets) {
    const renderer = renderers[target.stack];
    if (!renderer) continue;
    checkFile(target.stack, target.file, renderer(tokens));
  }

  // W3: writeTokens tambien emite g360_ui_theme.py (python) y
  // g360-tokens.tailwind.css (tailwind v4). Deben verificarse para detectar
  // drift aunque no esten en TOKEN_TARGETS.
  if (targets.some((t) => t.stack === 'python')) {
    checkFile('python', PYTHON_UI_THEME, renderPythonUiTheme(tokens));
  }
  const tailwindMajor = detectTailwindVersion(projectDir);
  if (tailwindMajor !== null && tailwindMajor >= 4 && targets.some((t) => t.stack === 'web')) {
    checkFile('tailwind', TOKEN_TARGETS.tailwind, renderTailwindTheme(tokens));
  }

  return result;
}

export default { checkTokens };
