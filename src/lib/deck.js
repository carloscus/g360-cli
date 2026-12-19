/**
 * @file deck.js
 * Parser puro de `.deck.md` (DSL G360 v1): string -> { meta, slides, warnings }.
 * Sin fs, sin Date, sin random, sin red. Determinista.
 *
 * DSL soportado (dialecto A):
 *   - Frontmatter opcional entre `---` ... `---` (solo pares `clave: valor`).
 *   - Separacion de slides: linea `^##\s+Slide\s+(\d+)\s*$`.
 *   - Claves por slide: `Clave: valor` (case-insensitive).
 *   - Filas de bloque: `celda1 | celda2 [| celda3]`; `!` marca celda;
 *     `->` o U+2193 como unica celda = flecha vertical (process).
 *
 * Dialecto B (outlook-extractor, `# Slide N - ...`, YAML anidado) NO esta en
 * alcance v1: si no hay ninguna linea `## Slide N` => error de formato (exit 2).
 */

import { DEFAULTS, LAYOUTS, BLOCKS } from './deck-defaults.js';

const SLIDE_RE = /^##\s+Slide\s+(\d+)\s*$/;
const FM_START = /^---\s*$/;
const KEY_RE = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/;

/** Normaliza entrada: quita BOM y CRLF -> LF. */
export function normalizeInput(text) {
  if (typeof text !== 'string') return '';
  let t = text;
  if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);
  return t.replace(/\r\n|\r/g, '\n');
}

/** Parsea un bloque frontmatter (solo pares clave: valor, una linea). */
function parseFrontmatter(lines) {
  const meta = {};
  const warnings = [];
  let i = 0;
  // Busca apertura `---`
  if (lines[0] && lines[0].trim() === '---') {
    i = 1;
    let closed = false;
    for (; i < lines.length; i++) {
      const raw = lines[i];
      if (raw.trim() === '---') { closed = true; i++; break; }
      const m = raw.match(/^([^:]+):\s*(.*)$/);
      if (!m) continue; // linea vacia o sin dos puntos: se ignora
      const key = m[1].trim().toLowerCase();
      const val = m[2].trim();
      if (key && !meta[key]) meta[key] = val;
      // claves desconocidas: se ignoran SIN warning (E1)
    }
    if (!closed) {
      warnings.push('Frontmatter sin cierre `---`; se ignora.');
      return { meta, warnings, start: 0 };
    }
  }
  return { meta, warnings, start: i };
}

/** Separa el texto en slides segun `## Slide N`. */
function splitSlides(lines, start) {
  const slides = []; // [{ n, label, bodyLines: [] }]
  let current = null;
  let foundSlideHeader = false;
  for (let i = start; i < lines.length; i++) {
    const m = lines[i].match(SLIDE_RE);
    if (m) {
      foundSlideHeader = true;
      if (current) slides.push(current);
      current = { n: parseInt(m[1], 10), label: lines[i], body: [] };
    } else if (current) {
      current.body.push(lines[i]);
    }
    // lineas antes del primer slide se ignoran
  }
  if (current) slides.push(current);
  return { slides, foundSlideHeader };
}

/** Reenumerar slides: orden real de aparicion, numeros 1..N. */
function renumber(slides) {
  return slides.map((s, idx) => ({ ...s, n: idx + 1 }));
}

/** Detecta si una linea es una clave de slide reconocida (cualquier Word:). */
function slideKeyOf(line) {
  const m = line.match(KEY_RE);
  if (!m) return null;
  const key = m[1].toLowerCase();
  return key;
}

/** Clasifica una linea dentro del cuerpo de un slide. */
function classifyLine(line) {
  const trimmed = line.trim();
  if (trimmed === '') return { type: 'blank' };
  const key = slideKeyOf(line);
  if (key) return { type: 'key', key, value: line.slice(line.indexOf(':') + 1) };
  return { type: 'text' };
}

/** Parsea las filas de un bloque (hasta la proxima clave reconocida o fin). */
function parseBlockRows(body, startIdx) {
  const rows = [];
  let i = startIdx;
  while (i < body.length) {
    const line = body[i];
    const cls = classifyLine(line);
    if (cls.type === 'key') break;
    if (cls.type === 'blank') { i++; continue; }
    // fila de bloque
    const cells = splitCells(line);
    rows.push({ line, cells, raw: line });
    i++;
  }
  return { rows, next: i };
}

function splitCells(line) {
  // `a | b [| c]`; `\|` = pipe literal
  const cells = [];
  let cur = '';
  let escaped = false;
  for (const ch of line) {
    if (escaped) { cur += ch; escaped = false; continue; }
    if (ch === '\\') { escaped = true; continue; }
    if (ch === '|') { cells.push(cur); cur = ''; continue; }
    cur += ch;
  }
  cells.push(cur);
  // trim cada celda (pero conservar contenido interno)
  return cells.map((c) => c.trim());
}

/** Parsea el contenido de una clave Body/Statement/etc hasta proxima clave. */
function parseTextBlock(body, startIdx) {
  const lines = [];
  let i = startIdx;
  while (i < body.length) {
    const cls = classifyLine(body[i]);
    if (cls.type === 'key') break;
    if (cls.type === 'blank') { i++; continue; }
    lines.push(body[i]);
    i++;
  }
  return { text: lines.join('\n').trim(), next: i };
}

/** Detecta lista de viñetas: linea empieza con `- `. */
function isBullet(line) {
  return /^-\s/.test(line);
}

/** Aplica indentacion maxima 1 nivel (2/4 espacios = un nivel). */
function bulletLevel(line) {
  const m = line.match(/^( {2,4}| {6,8}| {10,})-\s/);
  if (!m) return 0;
  return Math.min(1, Math.floor(m[0].length / 2));
}

/** Construye el objeto slide a partir de sus lineas de cuerpo. */
function buildSlide(slide, warnings) {
  const s = {
    n: slide.n,
    layout: DEFAULTS.layout,
    canvas: DEFAULTS.canvas,
    title: '',
    subtitle: '',
    statement: '',
    leftColumn: '',
    rightColumn: '',
    body: '',            // texto plano (parrafo o lista)
    bodyItems: [],       // [{text, level}]
    brief: '',
    notes: '',
    blocks: [],          // [{type, rows: [{cells, marked}], arrows}]
    image: null,         // {path, alt}
    ignoredKey: [],      // claves desconocidas conservadas
  };

  let i = 0;
  let currentBlock = null; // {type, rows}
  let blockStart = -1;

  while (i < slide.body.length) {
    const line = slide.body[i];
    const cls = classifyLine(line);

    if (cls.type === 'blank') { i++; continue; }

    if (cls.type === 'key') {
      // Cierra bloque abierto si hay uno
      if (currentBlock) {
        s.blocks.push(currentBlock);
        currentBlock = null;
      }

      const key = cls.key;
      const value = cls.value.trim();

      switch (key) {
        case 'layout':
          s.layout = LAYOUTS.has(value.toLowerCase()) ? value.toLowerCase() : DEFAULTS.layout;
          if (!LAYOUTS.has(value.toLowerCase())) {
            warnings.push(`Slide ${s.n}: layout desconocido "${value}"; fallback ${s.layout}.`);
          }
          break;
        case 'canvas':
          const c = value.toLowerCase();
          if (c === 'ink' || c === 'paper' || c === 'accent') s.canvas = c;
          else { s.canvas = DEFAULTS.canvas; warnings.push(`Slide ${s.n}: canvas desconocido "${value}"; fallback ${s.canvas}.`); }
          break;
        case 'title': s.title = value; break;
        case 'subtitle': s.subtitle = value; break;
        case 'statement': s.statement = value; break;
        case 'body': {
          if (value) {
            s.body = value;
            if (value.startsWith('- ')) s.bodyItems = parseBullets(value);
            break;
          }
          const tb = parseTextBlock(slide.body, i + 1);
          if (tb.text.startsWith('- ')) {
            s.bodyItems = parseBullets(tb.text);
            s.body = tb.text;
          } else {
            s.body = tb.text;
          }
          i = tb.next - 1; // el bucle hace i++
          break;
        }
        case 'brief': s.brief = value; break;
        case 'left': {
          if (value) { s.leftColumn = value; break; }
          const tb = parseTextBlock(slide.body, i + 1);
          s.leftColumn = tb.text;
          i = tb.next - 1;
          break;
        }
        case 'right': {
          if (value) { s.rightColumn = value; break; }
          const tb = parseTextBlock(slide.body, i + 1);
          s.rightColumn = tb.text;
          i = tb.next - 1;
          break;
        }
        case 'notes': s.notes = value; break;
        case 'image': {
          const [path, alt] = splitImage(value);
          s.image = { path, alt: alt || '' };
          break;
        }
        case 'block': {
          const bType = value.toLowerCase();
          const valid = BLOCKS.has(bType) ? bType : 'freeform';
          if (!BLOCKS.has(bType)) {
            warnings.push(`Slide ${s.n}: bloque desconocido "${value}"; se trata como freeform.`);
          }
          currentBlock = { type: valid, rows: [], arrows: [] };
          blockStart = i + 1;
          break;
        }
        default:
          // clave desconocida: se conserva como nota interna, sin perder (spec 4.3)
          s.ignoredKey.push({ key, value });
          warnings.push('Slide '+s.n+': clave ignorada "'+key+'".');
          break;
      }
      i++;
      continue;
    }

    // linea de texto (no clave) dentro de un bloque abierto
    if (currentBlock) {
      const { rows, next } = parseBlockRows(slide.body, i);
      for (const row of rows) currentBlock.rows.push(processRow(row.line, warnings, s.n));
      i = next;
      continue;
    }

    // texto suelto fuera de bloque/clave: se ignora (no es DSL valido)
    i++;
  }
  if (currentBlock) s.blocks.push(currentBlock);

  // validaciones de slide
  if (!s.title && !s.statement && s.layout !== 'section') {
    warnings.push(`Slide ${s.n}: falta Title y Statement.`);
  }
  return s;
}

function processRow(line, warnings, slideN) {
  const trimmed = line.trim();
  const marked = /^!/.test(trimmed);
  let content = marked ? trimmed.slice(1).trim() : trimmed;
  // E1: prefijo `- ` al inicio de la fila se ignora
  content = content.replace(/^-\s/, '');
  // flecha vertical: unica celda `->` o U+2193
  let isArrow = false;
  if (/^(->|↓)\s*$/.test(content)) isArrow = true;
  const cells = splitCells(content);
  // mas de 3 celdas => se unen con " / " en la ultima
  if (cells.length > 3) {
    warnings.push(`Slide ${slideN}: fila con ${cells.length} celdas; se unen en la ultima.`);
    const last = cells.slice(2).join(' / ');
    cells.length = 3;
    cells[2] = last;
  }
  // fila de una sola celda permitida
  return { cells, isMarked: marked, isArrow, raw: line };
}

function splitImage(value) {
  // `ruta|alt text` (alt opcional)
  const idx = value.indexOf('|');
  if (idx === -1) return [value.trim(), ''];
  return [value.slice(0, idx).trim(), value.slice(idx + 1).trim()];
}

function parseBullets(text) {
  const items = [];
  for (const line of text.split('\n')) {
    if (!/^-\s/.test(line)) continue;
    const content = line.replace(/^-\s/, '');
    const level = bulletLevel(line);
    items.push({ text: content, level });
  }
  return items;
}

/**
 * Punto de entrada del parser.
 * @param {string} text - Contenido del .deck.md (crudo).
 * @returns {{meta: Object, slides: Array, warnings: Array<string>}}
 */
export function parseDeck(text) {
  const warnings = [];
  const t = normalizeInput(text);
  const lines = t.split('\n');
  const fm = parseFrontmatter(lines);
  const meta = { ...fm.meta };
  // alias title -> deck
  if (!meta.deck && meta.title) meta.deck = meta.title;
  const { slides, foundSlideHeader } = splitSlides(lines, fm.start);
  if (!foundSlideHeader || slides.length === 0) {
    return {
      meta,
      slides: [],
      warnings: [
        'Formato no reconocido: se esperaba al menos una linea `## Slide N`.\n' +
        'Ejemplo valido:\n' +
        '---\n' +
        'deck: Mi deck\n' +
        '---\n' +
        '\n' +
        '## Slide 1\n' +
        'layout: title\n' +
        'Title: Mi titulo',
      ],
    };
  }
  const renum = renumber(slides);
  const parsed = renum.map((s) => buildSlide(s, warnings));
  // freeform: UN warning por deck si se usa (E1)
  if (parsed.some((s) => s.blocks.some((b) => b.type === 'freeform'))) {
    warnings.push('Bloque freeform usado (lista literal monoespaciada); sin maquetacion automatica.')
  }
  // Density warnings (E4): Body > 40 palabras o tabla > 8 filas
  for (const s of parsed) {
    const bodyText = (s.bodyItems && s.bodyItems.length ? s.bodyItems.map(b=>b.text).join(' ') : s.body||'')
    const words = bodyText.trim() ? bodyText.trim().split(/\s+/).length : 0
    if (words > DEFAULTS.bodyDensityWords) {
      warnings.push('Slide '+s.n+': densidad Body supera '+DEFAULTS.bodyDensityWords+' palabras ('+words+').')
    }
    for (const b of s.blocks) {
      if (b.type === 'table' && b.rows.length > DEFAULTS.tableDensityRows) {
        warnings.push('Slide '+s.n+': densidad tabla supera '+DEFAULTS.tableDensityRows+' filas ('+b.rows.length+').')
      }
    }
  }
  return { meta, slides: parsed, warnings };
}
