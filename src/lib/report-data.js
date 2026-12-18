/**
 * @file report-data.js
 * Parseo puro (sin IO) de CSV y JSON tabular para `g360 report`.
 *
 * Implementa E1-E6 de las enmiendas vinculantes (v1.1):
 *   E1: parser CSV RFC-4180 (maquina de estados), deteccion de delimitador,
 *       header (trim, vacios columna_N, duplicados _2), filas cortas/largas,
 *       lineas en blanco ignoradas, CSV vacio = error.
 *   E2: tipado por columna (number/date/text/empty) con calendario real,
 *       sorteo por sortKey, vacios al final, mixed_column / unsafe_number.
 *   E3: KPIs (filas, columnas, sum/avg/min/max redondeo 2 sin -0), filtros
 *       automaticos (text 2..50 distintos, distintos<noVacios, codepoint).
 *   E5: limites filas <= 50000 y payload embebido <= 8 MB UTF-8.
 *   E6: serializacion canonica JSON (claves orden fijas, escape < > & U+2028
 *       U+2029 -> \uXXXX).
 *
 * Todo devuelve errores como datos (never throws). El comando mapea a exit codes.
 * Determinista: sin Date, sin Math.random, sin performance.now, sin red.
 * UTF-8 / LF internos.
 */

const MAX_SAFE = Number.MAX_SAFE_INTEGER; // 2^53 - 1

// ---------------- Expresiones regulares de tipado (E2) ----------------

const NUMBER_RE = /^-?(0|[1-9]\d*)(\.\d+)?$/; // sin ceros a la izquierda, punto decimal
const COMMA_DEC_RE = /^-?\d+,\d{1,2}$/; // coma decimal unanime (1 o 2 decimales)

// Fecha: YYYY-MM-DD ; DD/MM/YYYY ; DD-MM-YYYY ; YYYY-MM-DDTHH:MM ; YYYY-MM-DDTHH:MM:SS
const RE_DATE_ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
const RE_DATE_DM_SLASH = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const RE_DATE_DM_DASH = /^(\d{2})-(\d{2})-(\d{4})$/;
const RE_DATE_ISO_HM = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
const RE_DATE_ISO_HMS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/;

// ---------------- Utilidades puras ----------------

function isBlankLine(cells) {
  return cells.length === 1 && cells[0] === '';
}

export function round2(v) {
  const r = Math.round((v + Number.EPSILON) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y, m) {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return [31, 0, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

/**
 * Valida una fecha real (calendario gregoriano).
 * @returns {{ok:boolean, sortKey:string}|null}
 */
function parseFecha(s) {
  let m;
  let y, mo, d, hh = 0, mm = 0, ss = 0;

  m = RE_DATE_ISO.exec(s);
  if (m) {
    y = Number(m[1]); mo = Number(m[2]); d = Number(m[3]);
  } else {
    m = RE_DATE_DM_SLASH.exec(s) || RE_DATE_DM_DASH.exec(s);
    if (m) {
      d = Number(m[1]); mo = Number(m[2]); y = Number(m[3]);
    } else {
      m = RE_DATE_ISO_HMS.exec(s) || RE_DATE_ISO_HM.exec(s);
      if (m) {
        y = Number(m[1]); mo = Number(m[2]); d = Number(m[3]);
        hh = Number(m[4]); mm = Number(m[5]);
        ss = m[6] !== undefined ? Number(m[6]) : 0;
      } else {
        return null;
      }
    }
  }

  if (y < 0 || y > 9999) return null;
  if (mo < 1 || mo > 12) return null;
  if (d < 1 || d > daysInMonth(y, mo)) return null;
  if (hh > 23 || mm > 59 || ss > 59) return null;

  const yStr = String(y).padStart(4, '0');
  const moStr = String(mo).padStart(2, '0');
  const dStr = String(d).padStart(2, '0');
  const sortKey = hh || mm || ss
    ? yStr + moStr + dStr + String(hh).padStart(2, '0') + String(mm).padStart(2, '0') + String(ss).padStart(2, '0')
    : yStr + moStr + dStr;
  return { ok: true, sortKey };
}

/** Tipo de una celda individual (sobre valor no vacio ya trim). */
function tipoCelda(val) {
  const t = val.trim();
  if (t === '') return 'vacio';
  if (NUMBER_RE.test(t)) return 'number';
  if (COMMA_DEC_RE.test(t)) return 'comaDecimal';
  if (parseFecha(t)) return 'date';
  return 'text';
}

// ---------------- E1: parser CSV RFC-4180 (maquina de estados) ----------------

/**
 * Parsea filas crudas con un delimitador dado, limitada a maxRows filas de datos.
 * Devuelve { filas: string[][], lineasConsumidas: number }.
 * No procesa header: solo separa celdas y filas.
 */
function parseRowsLimited(text, delimiter, maxRows) {
  const filas = [];
  let celda = [];
  let fila = [];
  let enComillas = false;
  let i = 0;
  const n = text.length;
  let filasDatos = 0;

  while (i < n) {
    const ch = text[i];
    if (enComillas) {
      if (ch === '"') {
        if (i + 1 < n && text[i + 1] === '"') {
          celda.push('"');
          i += 2;
          continue;
        }
        enComillas = false;
        i++;
        continue;
      }
      celda.push(ch);
      i++;
      continue;
    }

    // campo (fuera de comillas)
    if (ch === '"') {
      // RFC-4180: comillas solo al inicio de campo
      enComillas = true;
      i++;
      continue;
    }
    if (ch === delimiter) {
      fila.push(celda.join(''));
      celda = [];
      i++;
      continue;
    }
    if (ch === '\r') {
      fila.push(celda.join(''));
      celda = [];
      if (!isBlankLine(fila)) { filas.push(fila); filasDatos++; }
      fila = [];
      if (i + 1 < n && text[i + 1] === '\n') i += 2; else i += 1;
      if (filasDatos >= maxRows) break;
      continue;
    }
    if (ch === '\n') {
      fila.push(celda.join(''));
      celda = [];
      if (!isBlankLine(fila)) { filas.push(fila); filasDatos++; }
      fila = [];
      i++;
      if (filasDatos >= maxRows) break;
      continue;
    }
    celda.push(ch);
    i++;
  }

  // Resto sin salto final
  fila.push(celda.join(''));
  if (!isBlankLine(fila)) filas.push(fila);

  return { filas };
}

/**
 * Detecta el delimitador parseando las primeras hasta 5 filas no vacias por
 * candidato. Elegir el que logre >1 columna con cardinalidad consistente;
 * a igualdad, mayor numero de columnas; empate: ',' > ';' > '\t'.
 */
function detectarDelimitador(text) {
  const candidatos = [',', ';', '\t'];
  const mejor = { delimiter: ',', score: -1, cols: 0 };

  for (const d of candidatos) {
    const { filas } = parseRowsLimited(text, d, 5);
    if (filas.length === 0) continue;

    // Cardinalidad consistente: todas las filas tienen el mismo numero de columnas
    const colCounts = filas.map((f) => f.length);
    const first = colCounts[0];
    const consistente = colCounts.every((c) => c === first);

    if (!consistente) continue;
    if (first <= 1) continue;

    // Score: mayor numero de columnas es mejor
    if (first > mejor.cols) {
      mejor.delimiter = d;
      mejor.cols = first;
      mejor.score = 1;
    } else if (first === mejor.cols) {
      // Empate: preferencia ',' > ';' > '\t'
      const orden = { ',': 0, ';': 1, '\t': 2 };
      if (orden[d] < orden[mejor.delimiter]) {
        mejor.delimiter = d;
      }
    }
  }

  // Si ninguno consistente con >1 columna, elegir ',' por defecto (g360 ingest emite ',')
  return mejor.delimiter;
}

/**
 * Parsea texto CSV completo con un delimitador dado.
 * Devuelve { filas: string[][] } (todas las filas de datos, sin header).
 * Reutiliza la maquina de estados de parseRowsLimited sin limite de filas.
 */
function parseCsvFilas(text, delimiter) {
  return parseRowsLimited(text, delimiter, Infinity);
}

/**
 * Normaliza nombres de header (E1): trim, vacio -> columna_N (1-based),
 * duplicados exactos -> nombre_2, nombre_3 (primero queda igual).
 */
function normalizarHeader(celdasHeader) {
  const columnas = [];
  const visto = {};
  for (let idx = 0; idx < celdasHeader.length; idx++) {
    let nombre = celdasHeader[idx].trim();
    if (nombre === '') nombre = 'columna_' + (idx + 1);
    let final = nombre;
    if (visto[nombre] !== undefined) {
      let suf = 2;
      while (visto[nombre + '_' + suf] !== undefined) suf++;
      final = nombre + '_' + suf;
    }
    visto[nombre] = true;
    visto[final] = true;
    columnas.push({ name: final, index: idx });
  }
  return columnas;
}

// ---------------- E1-E2: parseCSV principal ----------------

/**
 * @param {string} text - Contenido CSV ya decodido (UTF-8 o latin1 por el caller).
 * @param {{delimiter?: string}} opts
 * @returns {{ok:boolean, error:string|null, columns:Array<{name:string,index:number}>,
 *   rows:Array<{original:string[]}>, warnings:Array<{code:string,count:number,detail:string}>,
 *   numDataRows:number}}
 */
export function parseCsv(text, { delimiter } = {}) {
  const warnings = [];

  if (typeof text !== 'string') {
    return { ok: false, error: 'Entrada CSV no es un string', columns: [], rows: [], warnings, numDataRows: 0 };
  }

  // Descarta BOM UTF-8
  let t = text;
  if (t.charCodeAt(0) === 0xFEFF) t = t.slice(1);

  // Detectar delimitador si no se paso
  let delim = delimiter;
  if (!delim) {
    delim = detectarDelimitador(t);
  } else if (delim !== ',' && delim !== ';' && delim !== '\t') {
    return { ok: false, error: 'Delimitador invalido: use , ; o tab', columns: [], rows: [], warnings, numDataRows: 0 };
  }

  const { filas: todasFilas } = parseCsvFilas(t, delim);

  if (todasFilas.length === 0) {
    return { ok: false, error: 'CSV vacio: no hay filas', columns: [], rows: [], warnings, numDataRows: 0 };
  }

  const headerCeldas = todasFilas[0];
  const filasDatos = todasFilas.slice(1);

  if (filasDatos.length === 0) {
    return { ok: false, error: 'CSV solo tiene header, no hay filas de datos', columns: [], rows: [], warnings, numDataRows: 0 };
  }

  const columnas = normalizarHeader(headerCeldas);
  const nCols = columnas.length;

  const rows = [];
  let irregular = false;

  for (const fila of filasDatos) {
    const original = [];
    for (let c = 0; c < nCols; c++) {
      original.push(c < fila.length ? fila[c] : '');
    }
    if (fila.length > nCols) irregular = true; // extras ignoradas
    if (fila.length < nCols) irregular = true; // rellenado con ''
    rows.push({ original });
  }

  if (irregular) {
    warnings.push({ code: 'irregular_rows', count: 1, detail: 'filas con numero de celdas distinto al header' });
  }

  return {
    ok: true,
    error: null,
    columns: columnas,
    rows,
    warnings,
    numDataRows: filasDatos.length,
  };
}

// ---------------- JSON tabular ----------------

/**
 * Valida que un valor sea escalar (permitido en JSON tabular v1).
 * null se permite (-> ''). Objetos/arrays anidados -> error.
 */
function esEscalar(v) {
  return v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
}

/**
 * Parsea JSON tabular: array de objetos, u objeto {rows, columns?}.
 * @param {string|Object} input
 * @returns {{ok:boolean, error:string|null, columns:Array<{name:string,index:number}>,
 *   rows:Array<{original:string[]}>, warnings:Array<{code:string,count:number,detail:string}>,
 *   numDataRows:number}}
 */
export function parseJsonTabular(input) {
  const warnings = [];
  let datos;

  if (typeof input === 'string') {
    input = input.replace(/^\uFEFF/, ''); // A2: descarta BOM UTF-8 antes de parsear
    try {
      datos = JSON.parse(input);
    } catch (e) {
      return { ok: false, error: 'JSON invalido: ' + e.message, columns: [], rows: [], warnings, numDataRows: 0 };
    }
  } else {
    datos = input;
  }

  let filasObjs;
  let columnasDecl;

  if (Array.isArray(datos)) {
    filasObjs = datos;
  } else if (datos && typeof datos === 'object' && !Array.isArray(datos)) {
    if (!Array.isArray(datos.rows)) {
      return { ok: false, error: 'JSON no tabular: se esperaba array o {rows, columns?}', columns: [], rows: [], warnings, numDataRows: 0 };
    }
    filasObjs = datos.rows;
    columnasDecl = datos.columns;
  } else {
    return { ok: false, error: 'JSON no tabular: valor raiz no es array ni objeto', columns: [], rows: [], warnings, numDataRows: 0 };
  }

  if (filasObjs.length === 0) {
    return { ok: false, error: 'JSON sin filas de datos', columns: [], rows: [], warnings, numDataRows: 0 };
  }

  // Determinar columnas
  let nombres;
  if (columnasDecl && Array.isArray(columnasDecl) && columnasDecl.length > 0) {
    nombres = columnasDecl.map((c) => String(c));
  } else {
    // Usar keys del primer objeto
    const primero = filasObjs[0];
    if (!primero || typeof primero !== 'object' || Array.isArray(primero)) {
      return { ok: false, error: 'JSON filas no son objetos planos', columns: [], rows: [], warnings, numDataRows: 0 };
    }
    nombres = Object.keys(primero);
  }

  // Validar anidado y construir filas
  const columnas = normalizarHeader(nombres);
  const nCols = columnas.length;
  const rows = [];

  for (const obj of filasObjs) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { ok: false, error: 'JSON fila no es un objeto plano', columns: [], rows: [], warnings, numDataRows: 0 };
    }
    const original = [];
    for (let c = 0; c < nCols; c++) {
      const nombre = columnas[c].name;
      const val = obj[nombre];
      if (val === undefined) {
        original.push('');
        continue;
      }
      if (!esEscalar(val)) {
        return { ok: false, error: 'JSON valor anidado no permitido en v1 (columna ' + nombre + ')', columns: [], rows: [], warnings, numDataRows: 0 };
      }
      original.push(val === null ? '' : String(val));
    }
    rows.push({ original });
  }

  return { ok: true, error: null, columns: columnas, rows, warnings, numDataRows: rows.length };
}

// ---------------- E2: inferencia de tipos por columna ----------------

/**
 * Infiere el kind de cada columna y agrega valores tipados a las filas.
 * @param {Array<{name:string,index:number}>} columnas
 * @param {Array<{original:string[]}>} rows
 * @returns {{columnas:Array<{name:string,index:number,kind:string}>,
 *   rows:Array<{original:string[], typed:Array}>,
 *   warnings:Array<{code:string,count:number,detail<string}>}>}
 */
export function inferTypes(columnas, rows) {
  const columnasTip = columnas.map((c) => ({ ...c, kind: 'text' }));
  const warnings = [];

  for (const col of columnasTip) {
    const idx = col.index;
    const noVacios = [];
    let tipos = {}; // tipo -> count

    for (const row of rows) {
      const v = row.original[idx];
      if (v.trim() === '') continue;
      noVacios.push(v);
      const tipo = tipoCelda(v);
      tipos[tipo] = (tipos[tipo] || 0) + 1;
    }

    if (noVacios.length === 0) {
      col.kind = 'empty';
      continue;
    }

    const tipoUnico = Object.keys(tipos);
    if (tipoUnico.length === 1) {
      const t = tipoUnico[0];
      if (t === 'number') {
        // Verificar MAX_SAFE_INTEGER para enteros
        let unsafe = false;
        for (const v of noVacios) {
          const t2 = v.trim();
          if (NUMBER_RE.test(t2) && !t2.includes('.')) {
            const num = Number(t2);
            if (Math.abs(num) > MAX_SAFE) { unsafe = true; break; }
          }
        }
        if (unsafe) {
          col.kind = 'text';
          warnings.push({ code: 'unsafe_number', count: 1, detail: 'columna ' + col.name + ' tiene entero fuera de MAX_SAFE_INTEGER' });
        } else {
          col.kind = 'number';
        }
      } else if (t === 'comaDecimal') {
        col.kind = 'number';
      } else if (t === 'date') {
        col.kind = 'date';
      } else {
        col.kind = 'text';
      }
    } else {
      // Mezcla de tipos -> text + mixed_column
      col.kind = 'text';
      warnings.push({ code: 'mixed_column', count: 1, detail: 'columna ' + col.name + ' mezcla tipos (no unanime)' });
    }
  }

  // Agregar typed a cada fila
  const rowsTip = rows.map((row) => {
    const typed = [];
    for (const col of columnasTip) {
      const v = row.original[col.index];
      if (v.trim() === '') {
        typed.push('');
        continue;
      }
      if (col.kind === 'number') {
        const t2 = v.trim();
        if (COMMA_DEC_RE.test(t2)) typed.push(Number(t2.replace(',', '.')));
        else typed.push(Number(t2));
      } else if (col.kind === 'date') {
        const pf = parseFecha(v.trim());
        typed.push(pf ? pf.sortKey : v);
      } else {
        typed.push(v);
      }
    }
    return { original: row.original, typed };
  });

  return { columnas: columnasTip, rows: rowsTip, warnings };
}

// ---------------- E3: KPIs ----------------

/**
 * @param {Array<{name:string,index:number,kind:string}>} columnas
 * @param {Array<{typed:Array}>} rows
 * @param {{kpiCols?: Array<string>}} opts
 * @returns {{ok:boolean, error:string|null, base:Array<{label:string,value:any}>,
 *   perColumn:Array<{columna:string,sum:number,avg:number,min:number,max:number,n:number}>}}
 */
export function computeKpis(columnas, rows, { kpiCols } = {}) {
  const base = [
    { label: 'Filas', value: rows.length },
    { label: 'Columnas', value: columnas.length },
  ];

  const numericas = columnas.filter((c) => c.kind === 'number');
  let seleccion;

  if (kpiCols && kpiCols.length > 0) {
    seleccion = [];
    for (const nombre of kpiCols) {
      const c = columnas.find((c) => c.name === nombre);
      if (!c) {
        return { ok: false, error: 'Columna KPI inexistente: ' + nombre, base, perColumn: [] };
      }
      if (c.kind !== 'number') {
        return { ok: false, error: 'Columna KPI no numerica: ' + nombre, base, perColumn: [] };
      }
      seleccion.push(c);
    }
  } else {
    seleccion = numericas.slice(0, 4);
  }

  const perColumn = [];
  for (const c of seleccion) {
    const idx = c.index;
    const valores = rows.map((r) => r.typed[idx]).filter((v) => v !== '' && v !== null && v !== undefined);
    const n = valores.length;
    if (n === 0) {
      perColumn.push({ columna: c.name, sum: 0, avg: 0, min: 0, max: 0, n: 0 });
      continue;
    }
    const sumRaw = valores.reduce((a, b) => a + b, 0);
    const sum = round2(sumRaw);
    const avg = round2(sumRaw / n);
    let min = valores[0];
    let max = valores[0];
    for (const vv of valores) {
      if (vv < min) min = vv;
      if (vv > max) max = vv;
    }
    perColumn.push({ columna: c.name, sum, avg, min, max, n });
  }

  return { ok: true, error: null, base, perColumn };
}

// ---------------- E3: filtros automaticos ----------------

/**
 * Columnas text con 2 <= distintos <= 50 y distintos < noVacios.
 * Valores unicos ordenados por codepoint asc. Vacios fuera.
 * @returns {{filtros:Array<{columna:string, valores:string[]}>}}
 */
export function computeFilters(columnas, rows, originalRows) {
  const filtros = [];
  for (const c of columnas) {
    if (c.kind !== 'text') continue;
    const idx = c.index;
    const noVacios = [];
    const distintosSet = new Set();
    for (let i = 0; i < rows.length; i++) {
      const v = originalRows[i].original[idx];
      if (v.trim() === '') continue;
      noVacios.push(v);
      distintosSet.add(v);
    }
    const d = distintosSet.size;
    if (d >= 2 && d <= 50 && d < noVacios.length) {
      const valores = Array.from(distintosSet).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      filtros.push({ columna: c.name, valores });
    }
  }
  return { filtros };
}

// ---------------- E6: serializacion canonica del payload ----------------

/** Escapa un string JSON con escapes requeridos por E6. */
function jsonStringCanon(s) {
  let out = '"';
  for (const ch of s) {
    if (ch === '<') out += '\\u003c';
    else if (ch === '>') out += '\\u003e';
    else if (ch === '&') out += '\\u0026';
    else if (ch === '\u2028') out += '\\u2028';
    else if (ch === '\u2029') out += '\\u2029';
    else if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else {
      const code = ch.codePointAt(0);
      if (code < 0x20) out += '\\u' + code.toString(16).padStart(4, '0');
      else out += ch;
    }
  }
  out += '"';
  return out;
}

function stringifyCanon(val) {
  if (val === null) return 'null';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return 'null';
    return String(val);
  }
  if (typeof val === 'string') return jsonStringCanon(val);
  if (Array.isArray(val)) {
    return '[' + val.map(stringifyCanon).join(',') + ']';
  }
  if (typeof val === 'object') {
    const keys = Object.keys(val).sort();
    const partes = [];
    for (const k of keys) {
      partes.push(jsonStringCanon(k) + ':' + stringifyCanon(val[k]));
    }
    return '{' + partes.join(',') + '}';
  }
  return 'null';
}

/**
 * Serializa un objeto a JSON canonico (claves ordenadas alfabeticamente,
 * escape E6). Determinista entre corridas.
 * @param {Object} obj
 * @returns {string}
 */
export function serializePayload(obj) {
  return stringifyCanon(obj);
}

// ---------------- Funcion principal (orquestador puro) ----------------

/**
 * Construye todo el reporte de datos a partir de un input (string CSV o JSON).
 * @param {string|Object} input - Texto CSV/JSON u objeto JSON tabular ya parseado.
 * @param {{delimiter?: string, encoding?: string, kpiCols?: Array<string>, title?: string}} opts
 * @returns {{ok:boolean, error:string|null, payload:string, bytes:number,
 *   columns:Array, rows:Array, tipos:Array, kpis:Object, filtros:Object,
 *   warnings:Array, numDataRows:number, limiteFilas:boolean, limiteBytes:boolean}}
 */
export function buildReportData(input, { delimiter, encoding, kpiCols, title } = {}) {
  // encoding se documenta; la decodificacion de bytes la hace el caller (IO).
  // Aceptamos utf8/latin1; si no es ninguno de estos, usamos el string tal cual.
  const enc = encoding && encoding !== 'utf8' && encoding !== 'latin1' ? 'utf8' : (encoding || 'utf8');

  let parseo;
  let esJson = false;

  if (typeof input === 'string') {
    const trimmed = input.trimStart();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      esJson = true;
      parseo = parseJsonTabular(input);
    } else {
      parseo = parseCsv(input, { delimiter });
    }
  } else {
    parseo = parseJsonTabular(input);
    esJson = true;
  }

  if (!parseo.ok) {
    return {
      ok: false, error: parseo.error, payload: '', bytes: 0,
      columns: [], rows: [], tipos: [], kpis: { base: [], perColumn: [] },
      filtros: { filtros: [] }, warnings: parseo.warnings,
      numDataRows: 0, limiteFilas: false, limiteBytes: false,
    };
  }

  const { columns, rows: rowsRaw, warnings: wParse } = parseo;
  const { columnas: columnasTip, rows: rowsTip, warnings: wTipo } = inferTypes(columns, rowsRaw);
  const kpis = computeKpis(columnasTip, rowsTip, { kpiCols });
  const filtros = computeFilters(columnasTip, rowsTip, rowsRaw);

  const warnings = [...wParse, ...wTipo];

  // Limites
  const numDataRows = rowsTip.length;
  const limiteFilas = numDataRows > 50000;

  // Payload canonico
  const payloadObj = {
    columns: columnasTip.map((c) => ({ name: c.name, kind: c.kind })),
    rows: rowsTip.map((r) => ({ o: r.original, t: r.typed })),
    tipos: columnasTip.map((c) => c.kind),
    kpis: kpis,
    filtros: filtros.filtros,
    warnings,
    title: title || '',
    encoding: enc,
  };

  let payload;
  let bytes;
  let limiteBytes = false;
  let error = null;

  if (limiteFilas) {
    error = 'Limite de filas superado: ' + numDataRows + ' (maximo 50000)';
  } else {
    payload = serializePayload(payloadObj);
    bytes = new TextEncoder().encode(payload).length;
    limiteBytes = bytes > 8 * 1024 * 1024;
    if (limiteBytes) {
      error = 'Payload embebido supera 8 MB: ' + bytes + ' bytes (maximo 8388608)';
    }
  }

  return {
    ok: !error,
    error,
    payload: payload || '',
    bytes: bytes || 0,
    columns: columnasTip,
    rows: rowsTip,
    tipos: columnasTip.map((c) => c.kind),
    kpis: kpis,
    filtros,
    warnings,
    numDataRows,
    limiteFilas,
    limiteBytes,
  };
}

export default {
  parseCsv,
  parseJsonTabular,
  inferTypes,
  computeKpis,
  computeFilters,
  serializePayload,
  buildReportData,
  round2,
};
