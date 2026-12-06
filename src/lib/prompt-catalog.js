import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PROMPTS_DIR = path.resolve(__dirname, '..', 'assets', 'contract', 'prompts');

/**
 * Lista los roles de prompt disponibles (nombres de archivo sin extensión).
 * Retorna un array ordenado alfabéticamente.
 */
export function listPromptRoles() {
  if (!fs.existsSync(PROMPTS_DIR)) {
    return [];
  }
  return fs
    .readdirSync(PROMPTS_DIR)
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
 * @returns {string} Cuerpo del prompt (texto, sin frontmatter)
 * @throws {Error} con mensaje accionable si el archivo no existe o está vacío
 */
export function loadPromptBody(role) {
  if (typeof role !== 'string' || role.trim() === '') {
    throw new Error(
      `prompt-catalog: se requiere un rol válido (string no vacío). Recibido: ${JSON.stringify(role)}`
    );
  }

  const filePath = path.join(PROMPTS_DIR, `${role}.body.md`);

  if (!fs.existsSync(filePath)) {
    const roles = listPromptRoles();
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

export { PROMPTS_DIR };
