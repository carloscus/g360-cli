import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Directorio de cuerpos de prompt por defecto (repo real).
 * @type {string}
 */
const DEFAULT_PROMPTS_DIR = path.resolve(__dirname, '..', 'assets', 'contract', 'prompts');

/**
 * Resuelve el directorio de prompts. Si se pasa root, usa <root>/src/assets/contract/prompts;
 * si no, el del repo real.
 * @param {string} [root] - Raíz del repo (opcional, para --root fixtures).
 * @returns {string}
 */
function promptsDir(root) {
  if (root) return path.resolve(root, 'src', 'assets', 'contract', 'prompts');
  return DEFAULT_PROMPTS_DIR;
}

/**
 * Lista los roles de prompt disponibles (nombres de archivo sin extensión).
 * Retorna un array ordenado alfabéticamente.
 * @param {string} [root] - Raíz del repo (opcional, para --root fixtures).
 */
export function listPromptRoles(root) {
  const dir = promptsDir(root);
  if (!fs.existsSync(dir)) {
    return [];
  }
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.body.md'))
    .map((f) => f.replace(/\.body\.md$/, ''))
    .sort();
}

/**
 * Carga el cuerpo canónico de un prompt de rol.
 *
 * El cuerpo es el contenido del archivo `src/assets/contract/prompts/<rol>.body.md`,
 * que ya está despojado del frontmatter YAML de `agents/<rol>.md`.
 *
 * @param {string} role - Nombre del rol (architect, reviewer, etc.)
 * @param {string} [root] - Raíz del repo (opcional, para --root fixtures).
 * @returns {string} Cuerpo del prompt (texto, sin frontmatter)
 * @throws {Error} con mensaje accionable si el archivo no existe o está vacío
 */
export function loadPromptBody(role, root) {
  if (typeof role !== 'string' || role.trim() === '') {
    throw new Error(
      `prompt-catalog: se requiere un rol válido (string no vacío). Recibido: ${JSON.stringify(role)}`
    );
  }

  const filePath = path.join(promptsDir(root), `${role}.body.md`);

  if (!fs.existsSync(filePath)) {
    const roles = listPromptRoles(root);
    throw new Error(
      `prompt-catalog: no se encontró el cuerpo canónico del rol '${role}'. ` +
        `Ruta esperada: ${filePath}. ` +
        `Roles disponibles: ${roles.length ? roles.join(', ') : '(ninguno)'}. ` +
        `Acción: crear src/assets/contract/prompts/${role}.body.md a partir del body de agents/${role}.md.`
    );
  }

  const body = fs.readFileSync(filePath, 'utf8');

  if (body.trim() === '') {
    throw new Error(
      `prompt-catalog: el cuerpo canónico del rol '${role}' está vacío (${filePath}). ` +
        `Acción: rellenar el archivo con el body extraído de agents/${role}.md.`
    );
  }

  return body;
}

export { DEFAULT_PROMPTS_DIR as PROMPTS_DIR, promptsDir };
