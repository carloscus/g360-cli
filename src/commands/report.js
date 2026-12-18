/**
 * @file commands/report.js
 * Comando `g360 report <input>` — CSV/JSON tabular a HTML autocontenido.
 *
 * IO inyectable ({readFile, writeFile, log, error}) patron slides: default fs/console.
 * Determinista: sin Date, Math.random, Intl, toLocaleString; sin paths absolutos en HTML.
 * Exit codes: 0 ok, 1 datos, 2 uso/IO/limites/escritura.
 */

import fs from 'fs'
import path from 'path'
import { buildReportData } from '../lib/report-data.js'
import { renderReport } from '../lib/report-html.js'

const MAX_PAGE_SIZE = 200
const MIN_PAGE_SIZE = 25
const DELIMITERS = { ',': ',', ';': ';', tab: '\t', '\t': '\t' }

/**
 * Resultado de validarFlags: { ok, code, msg, psNum, delim, sortParsed }
 */
function validarFlags(opts) {
  const {
    pageSize = '25', delimiter = null, encoding = 'utf8',
    sort = null, out = null, dryRun = false, json = false,
  } = opts

  // page-size: entero 5..200
  const psNum = Number(pageSize)
  if (!Number.isInteger(psNum) || psNum < MIN_PAGE_SIZE || psNum > MAX_PAGE_SIZE || String(psNum) !== String(pageSize).trim()) {
    return { ok: false, code: 2, msg: 'page-size invalido: entero 5..200' }
  }

  // delimiter
  let delim = delimiter
  if (delim !== null && delim !== undefined) {
    if (!(delim in DELIMITERS)) {
      return { ok: false, code: 2, msg: 'delimiter invalido: use , ; o tab' }
    }
    delim = DELIMITERS[delim]
  }

  // encoding
  if (encoding !== 'utf8' && encoding !== 'latin1') {
    return { ok: false, code: 2, msg: 'encoding invalido: use utf8 o latin1' }
  }

  // sort: columna[:asc|desc]
  let sortParsed = null
  if (sort) {
    const partes = String(sort).split(':')
    const col = partes[0]
    const dir = partes[1] || 'asc'
    if (dir !== 'asc' && dir !== 'desc') {
      return { ok: false, code: 2, msg: 'sort dir invalida: use asc o desc' }
    }
    if (!col) {
      return { ok: false, code: 2, msg: 'sort invalido: se requiere columna' }
    }
    sortParsed = { column: col, dir }
  }

  // mutex
  if (out === '-' && json) {
    return { ok: false, code: 2, msg: '--json y --out - son mutuamente excluyentes' }
  }
  if (out === '-' && dryRun) {
    return { ok: false, code: 2, msg: '--dry-run y --out - son mutuamente excluyentes' }
  }

  return { ok: true, psNum, delim, sortParsed }
}

/**
 * Resuelve rutas y titulos a partir del input y opts.
 * Devuelve { inputAbs, dirInput, base, defaultOut, outTarget, reportTitle }.
 */
function resolverRutas(input, opts) {
  const { out = null, title = null } = opts
  const inputAbs = path.resolve(process.cwd(), input)
  const dirInput = path.dirname(inputAbs)
  const base = path.basename(input, path.extname(input) || '')
  const defaultOut = path.join(dirInput, base + '.report.html')
  const outTarget = out === '-' ? '-' : (out ? path.resolve(process.cwd(), out) : defaultOut)
  const reportTitle = title || base
  return { inputAbs, dirInput, base, defaultOut, outTarget, reportTitle }
}

/**
 * Construye el objeto JSON de salida (orden fijo de claves).
 */
function construirJsonObj(data, reportTitle, psNum, outTarget, sortParsed, bytes) {
  return {
    ok: true,
    title: reportTitle,
    rows: data.numDataRows,
    columns: data.columns.length,
    pageSize: psNum,
    out: outTarget,
    sort: sortParsed,
    kpis: (data.kpis.perColumn || []).map((c) => ({
      columna: c.columna,
      sum: c.sum,
      avg: c.avg,
      min: c.min,
      max: c.max,
      n: c.n,
    })),
    filters: (data.filtros.filtros || []).map((f) => ({
      column: f.columna,
      values: f.valores,
    })),
    warnings: (data.warnings || []).map((w) => ({
      code: w.code,
      count: w.count,
      detail: w.detail,
    })),
    bytes,
  }
}

/**
 * Ejecuta el comando. Devuelve { code, out, json }.
 * @param {string} input - ruta al CSV/JSON
 * @param {Object} opts - {out, title, kpi, sort, pageSize, delimiter, encoding, strict, json, dryRun}
 * @param {Object} io - {readFile, writeFile, log, error} (inyectable; default fs/console)
 */
export async function report(input, opts = {}, io = {}) {
  const { encoding = 'utf8', kpi = [], strict = false, json = false, dryRun = false } = opts
  const readFile = io.readFile || fs.readFileSync.bind(fs)
  const writeFile = io.writeFile || fs.writeFileSync.bind(fs)
  const log = io.log || console.log
  const logErr = io.error || io.log || console.error

  /** E7: todo error de uso/datos/IO se loguea a stderr (error: <msg>) y no se imprime en stdout. */
  function fail(code, msg) {
    logErr('error: ' + msg)
    return { code, out: '', json: { code, error: msg } }
  }

  // ---------- Validacion de flags de uso (exit 2) ----------
  const vf = validarFlags(opts)
  if (!vf.ok) {
    return fail(vf.code, vf.msg)
  }
  const { psNum, delim, sortParsed } = vf

  // ---------- Resolucion de rutas ----------
  const { inputAbs, outTarget, reportTitle, base } = resolverRutas(input, opts)

  // ---------- Leer input (exit 2 si inexistente/ilegible) ----------
  let texto
  try {
    const raw = await readFile(inputAbs)
    texto = Buffer.isBuffer(raw) ? raw.toString(encoding) : String(raw)
  } catch (e) {
    return fail(2, 'no se pudo leer: ' + e.message)
  }

  // ---------- buildReportData (limites exit 2, datos exit 1) ----------
  const data = buildReportData(texto, { delimiter: delim, encoding, kpiCols: kpi, title: reportTitle })

  if (data.limiteFilas) {
    return fail(2, 'Limite de filas superado: ' + data.numDataRows + ' (maximo 50000); filtre o divida el archivo')
  }
  if (data.limiteBytes) {
    return fail(2, 'Payload embebido supera 8 MB: ' + data.bytes + ' bytes (maximo 8388608); reduzca filas o columnas')
  }
  if (!data.ok) {
    return fail(1, data.error)
  }

  // ---------- Validar --kpi (col existente y number => exit 1) ----------
  if (!data.kpis.ok) {
    return fail(1, data.kpis.error)
  }

  // ---------- Validar --sort columna existente (exit 1) ----------
  const nombresCol = data.columns.map((c) => c.name)
  if (sortParsed && !nombresCol.includes(sortParsed.column)) {
    return fail(1, 'columna de sort inexistente: ' + sortParsed.column)
  }

  // ---------- Warnings SIEMPRE a stderr ----------
  data.warnings.forEach((w) => {
    logErr('aviso: ' + w.code + ': ' + w.detail)
  })

  // ---------- --strict con warnings => exit 1, sin escribir, stdout vacio ----------
  if (strict && data.warnings.length) {
    const err = 'error: ' + data.warnings.length + ' aviso(s) con --strict'
    logErr(err)
    return { code: 1, out: '', json: { code: 1, error: err } }
  }

  // ---------- Render ----------
  const html = renderReport(data, {
    pageSize: psNum,
    sort: sortParsed,
    title: reportTitle,
    base,
  })
  const bytes = new TextEncoder().encode(html).length

  // ---------- JSON de salida (orden fijo de claves) ----------
  const jsonObj = construirJsonObj(data, reportTitle, psNum, outTarget, sortParsed, bytes)

  // ---------- Escritura ----------
  if (!dryRun && outTarget !== '-') {
    try {
      writeFile(outTarget, html)
    } catch (e) {
      return fail(2, 'no se pudo escribir: ' + e.message)
    }
  }

  // ---------- stdout ----------
  if (dryRun) {
    const lineas = []
    lineas.push('Reporte: ' + reportTitle)
    lineas.push('Filas: ' + data.numDataRows)
    lineas.push('Columnas: ' + data.columns.length)
    lineas.push('Page size: ' + psNum)
    lineas.push('Salida: ' + outTarget + ' (dry-run: no se escribio)')
    const kpisTxt = (data.kpis.perColumn || []).map((c) => c.columna + '=' + c.sum).join(', ')
    lineas.push('KPIs: ' + kpisTxt)
    const filtrosTxt = (data.filtros.filtros || []).map((f) => f.columna + ':' + f.valores.join(',')).join('; ')
    lineas.push('Filtros: ' + filtrosTxt)
    const avisosTxt = (data.warnings || []).map((w) => w.code + ':' + w.detail).join('; ')
    lineas.push('Avisos: ' + avisosTxt)
    const outTxt = lineas.join('\n')
    if (json) {
      return { code: 0, out: JSON.stringify(jsonObj), json: jsonObj }
    }
    return { code: 0, out: outTxt, json: jsonObj }
  }

  if (outTarget === '-') {
    // stdout = solo HTML; avisos ya fueron a stderr
    return { code: 0, out: html, json: jsonObj }
  }

  if (json) {
    return { code: 0, out: JSON.stringify(jsonObj), json: jsonObj }
  }

  // normal: una linea
  const outTxt = 'reporte: ' + outTarget + ' (' + data.numDataRows + ' filas, ' + data.columns.length + ' columnas)'
  return { code: 0, out: outTxt, json: jsonObj }
}

export default { report }
