/**
 * @file src/lib/guardian-parser.js
 * @description Parser Markdown por bloques y detectores de señales/predicados
 * para el agente guardian (Fase B).
 *
 * Bloques soportados: heading, paragraph, fenced-code, blockquote, list,
 * thematic-break, html-comment, table. Cualquier bloque no reconocido =>
 * NO_VERIFICADO (no se puede inferir estado).
 *
 * Read-only: solo lee strings, no toca el filesystem.
 */

import { CONTEXT_SIGNALS, PREDICADO_TIPOS } from './guardian.js';

/* ─────────────────────────────────────────────
   1. Parser Markdown por bloques
   ───────────────────────────────────────────── */

/**
 * Tipo de bloque markdown reconocido.
 */
export const BLOQUE_TIPO = {
  HEADING: 'heading',
  PARAGRAPH: 'paragraph',
  FENCED_CODE: 'fenced-code',
  BLOCKQUOTE: 'blockquote',
  LIST: 'list',
  THEMATIC_BREAK: 'thematic-break',
  HTML_COMMENT: 'html-comment',
  TABLE: 'table',
  UNKNOWN: 'unknown',
};

/**
 * Representa un bloque parseado del markdown.
 * @typedef {Object} BloqueMarkdown
 * @property {string} tipo - Uno de BLOQUE_TIPO
 * @property {string} contenido - Texto del bloque (sin markers)
 * @property {number} lineaInicio - Línea de inicio (1-based)
 * @property {number} lineaFin - Línea de fin (1-based)
 * @property {Object} [metadatos] - Datos extra (nivel de heading, idioma de código, etc.)
 */

/**
 * Busca el cierre de un comentario HTML (<!-- ... -->, posiblemente multilínea).
 * @param {string[]} lineas
 * @param {number} desde - Índice de la línea que abre el comentario
 * @returns {number} Índice exclusive del fin (línea después del -->)
 */
function buscarCierreHtmlComment(lineas, desde) {
  for (let j = desde; j < lineas.length; j++) {
    if (lineas[j].includes('-->')) return j + 1;
  }
  return lineas.length;
}

/**
 * Parsea un comentario HTML (<!-- ... -->).
 * @param {string[]} lineas
 * @param {number} desde
 * @returns {BloqueMarkdown}
 */
function parseHtmlComment(lineas, desde) {
  const fin = buscarCierreHtmlComment(lineas, desde + 1);
  const contenido = lineas.slice(desde, fin).join('\n');
  return {
    tipo: BLOQUE_TIPO.HTML_COMMENT,
    contenido,
    lineaInicio: desde + 1,
    lineaFin: fin,
    metadatos: { siguienteLinea: fin },
  };
}

/**
 * Parsea un texto Markdown en una lista de bloques.
 * @param {string} markdown - Texto Markdown
 * @returns {Array<BloqueMarkdown>} Bloques en orden de aparición
 */
export function parseMarkdown(markdown) {
  if (typeof markdown !== 'string') return [];

  const lineas = markdown.split(/\r?\n/);
  const bloques = [];
  let i = 0;

  while (i < lineas.length) {
    const linea = lineas[i];

    // HTML comment: <!-- ... --> (puede ser multilínea)
    if (linea.trim().startsWith('<!--')) {
      bloques.push(parseHtmlComment(lineas, i));
      i = bloques[bloques.length - 1].metadatos.siguienteLinea;
      continue;
    }

    // Fenced code: ``` o ~~~
    const fencedMatch = linea.match(/^(\s*)(```|~~~)(\s*.*)?$/);
    if (fencedMatch) {
      const fin = buscarCierreFenced(lineas, i + 1, fencedMatch[2]);
      const contenido = lineas.slice(i + 1, fin).join('\n');
      const idioma = (fencedMatch[3] || '').trim();
      bloques.push({
        tipo: BLOQUE_TIPO.FENCED_CODE,
        contenido,
        lineaInicio: i + 1,
        lineaFin: fin,
        metadatos: { idioma, siguienteLinea: fin + 1 },
      });
      i = fin + 1;
      continue;
    }

    // Thematic break: ---, ***, ___ (al menos 3 chars, solo guiones/asteriscos/guiones bajos)
    if (/^(\s*)([\-*_])(\s*\2){2,}\s*$/.test(linea)) {
      bloques.push({
        tipo: BLOQUE_TIPO.THEMATIC_BREAK,
        contenido: linea.trim(),
        lineaInicio: i + 1,
        lineaFin: i + 1,
      });
      i++;
      continue;
    }

    // Blockquote: comienza con >
    if (/^\s*>/.test(linea)) {
      const fin = buscarCierreBlockquote(lineas, i + 1);
      const contenido = lineas
        .slice(i, fin)
        .map((l) => l.replace(/^\s*>\s?/, ''))
        .join('\n');
      bloques.push({
        tipo: BLOQUE_TIPO.BLOCKQUOTE,
        contenido,
        lineaInicio: i + 1,
        lineaFin: fin,
      });
      i = fin;
      continue;
    }

    // Table: línea con | al menos dos celdas
    if (/^\s*\|.*\|\s*$/.test(linea) && !/^\s*\|?\s*:?\-+:?\s*(\|:?\-+:?\s*)+\s*$/.test(linea)) {
      const fin = buscarCierreTable(lineas, i + 1);
      const contenido = lineas.slice(i, fin).join('\n');
      bloques.push({
        tipo: BLOQUE_TIPO.TABLE,
        contenido,
        lineaInicio: i + 1,
        lineaFin: fin,
      });
      i = fin;
      continue;
    }

    // List: comienza con -, *, + o número seguido de .
    if (/^\s*([\-*+]|\d+\.)\s+/.test(linea)) {
      const fin = buscarCierreList(lineas, i + 1);
      const contenido = lineas.slice(i, fin).join('\n');
      bloques.push({
        tipo: BLOQUE_TIPO.LIST,
        contenido,
        lineaInicio: i + 1,
        lineaFin: fin,
      });
      i = fin;
      continue;
    }

    // Heading: # ## ... o texto subrayado con === / ---
    const headingMatch = linea.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      bloques.push({
        tipo: BLOQUE_TIPO.HEADING,
        contenido: headingMatch[2].trim(),
        lineaInicio: i + 1,
        lineaFin: i + 1,
        metadatos: { nivel: headingMatch[1].length },
      });
      i++;
      continue;
    }

    // Paragraph: cualquier otra línea no vacía; agrupar líneas contiguas
    if (linea.trim().length > 0) {
      const fin = buscarCierreParagraph(lineas, i + 1);
      const contenido = lineas.slice(i, fin).join(' ');
      bloques.push({
        tipo: BLOQUE_TIPO.PARAGRAPH,
        contenido,
        lineaInicio: i + 1,
        lineaFin: fin - 1,
      });
      i = fin;
      continue;
    }

    // Línea vacía: saltar
    i++;
  }

  return bloques;
}

/**
 * Busca el cierre de un bloque de código fenced (``` o ~~~).
 * @param {string[]} lineas
 * @param {number} desde - Línea después del opening fence
 * @param {string} marker - ``` o ~~~
 * @returns {number} Índice de la línea del closing fence (exclusive)
 */
function buscarCierreFenced(lineas, desde, marker) {
  for (let j = desde; j < lineas.length; j++) {
    if (lineas[j].trim().startsWith(marker)) return j;
  }
  return lineas.length; // sin cierre: hasta el final
}

/**
 * Busca el cierre de un blockquote (líneas seguidas que empiezan con >).
 * @param {string[]} lineas
 * @param {number} desde
 * @returns {number} Índice exclusive del fin
 */
function buscarCierreBlockquote(lineas, desde) {
  for (let j = desde; j < lineas.length; j++) {
    if (!/^\s*>/.test(lineas[j])) return j;
  }
  return lineas.length;
}

/**
 * Busca el cierre de una tabla (líneas seguidas con |).
 * @param {string[]} lineas
 * @param {number} desde
 * @returns {number} Índice exclusive del fin
 */
function buscarCierreTable(lineas, desde) {
  for (let j = desde; j < lineas.length; j++) {
    if (!/^\s*\|.*\|\s*$/.test(lineas[j])) return j;
  }
  return lineas.length;
}

/**
 * Busca el cierre de una lista (líneas seguidas de items de lista).
 * @param {string[]} lineas
 * @param {number} desde
 * @returns {number} Índice exclusive del fin
 */
function buscarCierreList(lineas, desde) {
  for (let j = desde; j < lineas.length; j++) {
    const l = lineas[j];
    if (l.trim().length === 0) return j;
    if (/^\s*([\-*+]|\d+\.)\s+/.test(l)) continue;
    // Línea indentada sin marcador de lista: podría ser continuación, pero
    // para conservar simplicidad, cortamos aquí.
    return j;
  }
  return lineas.length;
}

/**
 * Busca el cierre de un párrafo (líneas no vacías que no inician otro bloque).
 * @param {string[]} lineas
 * @param {number} desde
 * @returns {number} Índice exclusive del fin
 */
function buscarCierreParagraph(lineas, desde) {
  for (let j = desde; j < lineas.length; j++) {
    const l = lineas[j];
    if (l.trim().length === 0) return j;
    if (/^\s*>/.test(l)) return j;
    if (/^\s*(```|~~~)/.test(l)) return j;
    if (/^\s*([\-*+]|\d+\.)\s+/.test(l)) return j;
    if (/^#{1,6}\s/.test(l)) return j;
    if (/^\s*\|.*\|\s*$/.test(l)) return j;
    if (/^(\s*)([\-*_])(\s*\2){2,}\s*$/.test(l)) return j;
    if (l.trim().startsWith('<!--')) return j;
  }
  return lineas.length;
}

/* ─────────────────────────────────────────────
   2. Detectores de señales de contexto
   ───────────────────────────────────────────── */

/**
 * Detecta cuáles señales de contexto están presentes en los bloques.
 * @param {Array<BloqueMarkdown>} bloques
 * @returns {Array<string>} Lista de señales detectadas (subset de CONTEXT_SIGNALS)
 */
export function detectarSignales(bloques) {
  const detectadas = new Set();

  for (const bloque of bloques) {
    switch (bloque.tipo) {
      case BLOQUE_TIPO.HEADING:
        // example-heading: heading que parece ejemplo (contiene "ejemplo" o "example")
        if (/ejemplo|example/i.test(bloque.contenido)) {
          detectadas.add('example-heading');
        }
        break;
      case BLOQUE_TIPO.BLOCKQUOTE:
        detectadas.add('blockquote');
        break;
      case BLOQUE_TIPO.FENCED_CODE:
        detectadas.add('fenced-code');
        break;
      case BLOQUE_TIPO.TABLE:
      case BLOQUE_TIPO.PARAGRAPH:
      case BLOQUE_TIPO.LIST:
        // top-level: contenido a nivel raíz (fuera de blockquote/código)
        detectadas.add('top-level');
        break;
      default:
        break;
    }
  }

  // third-party-citation: detectar citas de terceros (URLs o nombres de dominio conocidos)
  const texto = bloques.map((b) => b.contenido).join('\n');
  if (/https?:\/\/|@[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+/.test(texto)) {
    detectadas.add('third-party-citation');
  }

  return [...detectadas].sort();
}

/**
 * Valida que una señal sea del conjunto cerrado.
 * @param {string} senal
 * @returns {boolean}
 */
export function senalValida(senal) {
  return CONTEXT_SIGNALS.includes(senal);
}

/* ─────────────────────────────────────────────
   3. Evaluadores de predicados declarativos
   ───────────────────────────────────────────── */

/**
 * Evalúa un predicado contra un conjunto de bloques y (opcionalmente) el
 * filesystem real para `ruta-existe`.
 * @param {Object} predicado - { tipo, valor }
 * @param {Array<BloqueMarkdown>} bloques
 * @param {Object} [opciones]
 * @param {string} [opciones.raiz] - Raíz para validar rutas (ruta-existe)
 * @returns {boolean}
 */
export function evaluarPredicado(predicado, bloques, opciones = {}) {
  const { tipo, valor } = predicado;

  if (!PREDICADO_TIPOS.includes(tipo)) {
    throw new Error(`predicado no permitido: ${tipo}`);
  }

  switch (tipo) {
    case 'ruta-existe':
      return predRutaExiste(valor, opciones.raiz);
    case 'encabezado-presente':
      return predEncabezadoPresente(valor, bloques);
    case 'lista-no-vacia':
      return predListaNoVacia(valor, bloques);
    case 'seccion-presente':
      return predSeccionPresente(valor, bloques);
    case 'contiene-texto':
      return predContieneTexto(valor, bloques);
    case 'sin-patron':
      return predSinPatron(valor, bloques);
    default:
      return false;
  }
}

/**
 * Predicado ruta-existe: verifica que una ruta existe en el filesystem real.
 * @param {string} valor - Ruta relativa
 * @param {string} [raiz] - Raíz contra la cual resolver
 * @returns {boolean}
 */
function predRutaExiste(valor, raiz) {
  const rutaCompleta = raiz ? require('path').resolve(raiz, valor) : valor;
  return require('fs-extra').existsSync(rutaCompleta);
}

/**
 * Predicado encabezado-presente: existe un heading con el texto dado.
 * @param {string} valor - Texto del encabezado (busca coincidencia parcial, case-insensitive)
 * @param {Array<BloqueMarkdown>} bloques
 * @returns {boolean}
 */
function predEncabezadoPresente(valor, bloques) {
  const buscar = valor.toLowerCase();
  return bloques.some(
    (b) => b.tipo === BLOQUE_TIPO.HEADING && b.contenido.toLowerCase().includes(buscar)
  );
}

/**
 * Predicado lista-no-vacia: existe una lista con al menos un item.
 * @param {string} _valor - (no usado, se evalúa la existencia de listas)
 * @param {Array<BloqueMarkdown>} bloques
 * @returns {boolean}
 */
function predListaNoVacia(_valor, bloques) {
  return bloques.some((b) => b.tipo === BLOQUE_TIPO.LIST && b.contenido.trim().length > 0);
}

/**
 * Predicado seccion-presente: existe una sección (heading) que contenga el texto.
 * @param {string} valor
 * @param {Array<BloqueMarkdown>} bloques
 * @returns {boolean}
 */
function predSeccionPresente(valor, bloques) {
  return predEncabezadoPresente(valor, bloques);
}

/**
 * Predicado contiene-texto: algún bloque contiene el texto dado.
 * @param {string} valor
 * @param {Array<BloqueMarkdown>} bloques
 * @returns {boolean}
 */
function predContieneTexto(valor, bloques) {
  const buscar = valor.toLowerCase();
  return bloques.some((b) => b.contenido.toLowerCase().includes(buscar));
}

/**
 * Predicado sin-patron: ningún bloque contiene el patrón dado.
 * @param {string} valor - Patrón (string literal o regex entre /.../)
 * @param {Array<BloqueMarkdown>} bloques
 * @returns {boolean}
 */
function predSinPatron(valor, bloques) {
  let regex;
  if (valor.startsWith('/') && valor.endsWith('/') && valor.length > 2) {
    regex = new RegExp(valor.slice(1, -1));
  } else {
    regex = new RegExp(valor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }
  const buscar = regex;
  return !bloques.some((b) => buscar.test(b.contenido));
}

export { BLOQUE_TIPO };
