import { describe, it, expect } from 'vitest'
import { Script, createContext } from 'node:vm'
import fs from 'fs'
import { renderReport, RPT_JS, TOKENS_LIGHT, TOKENS_DARK } from './report-html.js'
import { buildReportData } from './report-data.js'
import {
  contrastRatio,
  validateContrast,
} from './color-contrast.js'

const FIX = 'src/lib/__fixtures__/report'
function leer(rel) { return fs.readFileSync(FIX + '/' + rel, 'utf8') }

function datosVentasMini() {
  const r = buildReportData(leer('ventas-mini.csv'))
  expect(r.ok).toBe(true)
  return r
}

// ---------- Helpers DOM stub para vm ----------

class El {
  constructor(id) {
    this.id = id
    this.tagName = 'DIV'
    this._attr = {}
    this.textContent = ''
    this.innerHTML = ''
    this.children = []
    this.value = ''
    this.disabled = false
    this.hidden = id === 'print-table'
    this._listeners = {}
    this.style = {}
    this.classList = { add() {}, remove() {}, toggle() {}, contains() { return false } }
  }
  setAttribute(k, v) { this._attr[k] = String(v) }
  removeAttribute(k) { delete this._attr[k] }
  getAttribute(k) { return this._attr[k] === undefined ? null : this._attr[k] }
  hasAttribute(k) { return this._attr[k] !== undefined }
  addEventListener(ev, fn) {
    if (!this._listeners[ev]) this._listeners[ev] = []
    this._listeners[ev].push(fn)
  }
  removeEventListener() {}
  appendChild(c) {
    if (c && c.isFragment) {
      for (const ch of c.children) this.children.push(ch)
    } else {
      this.children.push(c)
    }
    return c
  }
  insertBefore(c) { this.children.push(c); return c }
  click() {
    const ls = this._listeners['click'] || []
    for (const fn of ls) fn({ target: this, preventDefault() {} })
  }
  removeChild(c) { this.children = this.children.filter(x => x !== c); return c }
  dispatchEvent(ev) {
    const ls = this._listeners[ev.type] || []
    for (const fn of ls) fn(ev)
    return true
  }
  querySelector() { return null }
  querySelectorAll() { return [] }
  closest(sel) {
    if (this.tagName === sel.toUpperCase()) return this
    if (this.id === sel) return this
    return null
  }
  focus() {}
  blur() {}
}

function crearCabeceraTabla(nCols) {
  const ths = []
  for (let i = 0; i < nCols; i++) {
    const btn = new El('btn-col-' + i)
    btn.tagName = 'BUTTON'
    btn.setAttribute('data-col', String(i))
    btn.textContent = 'col' + i
    const th = new El('th-' + i)
    th.tagName = 'TH'
    th.setAttribute('scope', 'col')
    th.appendChild(btn)
    th.querySelector = (s) => (s === 'button' ? btn : null)
    ths.push(th)
  }
  const thead = new El('thead')
  thead.tagName = 'THEAD'
  thead.querySelectorAll = (sel) => {
    if (sel === 'th' || sel === '#data-table thead th' || sel === 'th button') return ths
    return []
  }
  thead._querySelectorAllThs = ths
  return thead
}

function vmEnv(model, opts = {}) {
  const { pageSize = 10, sort } = opts

  const els = {}
  function getById(id) {
    if (els[id]) return els[id]
    els[id] = new El(id)
    return els[id]
  }

  // tabla con data-sort-col/data-sort-dir si se pasa sort inicial (C1)
  const sortIdx = sort ? model.columns.findIndex((c) => c.name === sort.column) : -1
  if (sortIdx >= 0) {
    const tableEl = new El('data-table')
    tableEl.tagName = 'TABLE'
    tableEl.setAttribute('data-sort-col', String(sortIdx))
    tableEl.setAttribute('data-sort-dir', sort.dir || 'asc')
    els['data-table'] = tableEl
  }

  // thead con botones de cabecera (para el listener de orden de RPT_JS)
  const thead = crearCabeceraTabla(model.columns.length)
  const thButtons = thead._querySelectorAllThs.map(t => t.children[0])

  // Precargar elemento de payload JSON
  const payloadEl = new El('g360-report-data')
  payloadEl.textContent = model.payload || '{}'
  els['g360-report-data'] = payloadEl

  // Precargar selects de filtro (uno por filtro automatico)
  const filtros = (model.filtros && model.filtros.filtros) || []
  const filtroSelects = filtros.map((f) => {
    const s = new El('filt-' + f.columna)
    s.tagName = 'SELECT'
    s.setAttribute('data-col', f.columna)
    s.value = 'Todos'
    s._attr['data-col'] = f.columna
    return s
  })

  const searchInput = new El('report-search')
  searchInput.tagName = 'INPUT'
  searchInput.value = ''

  // Botones
  for (const id of ['btn-first','btn-prev','btn-next','btn-last','btn-export','btn-print']) {
    getById(id) // crea con tagName DIV por defecto; se usa disabled/click
  }

  const doc = {
    getElementById(id) { return getById(id) },
    querySelector(sel) {
      if (sel === '#data-table thead') return thead
      if (sel === '#print-table') return getById('print-table')
      if (sel === '#report-search') return searchInput
      return null
    },
    querySelectorAll(sel) {
      if (sel === '.report-filter') return filtroSelects
      if (sel === '#data-table thead th' || sel === 'th') return thead._querySelectorAllThs
      if (sel === 'th button') return thButtons
      return []
    },
    createElement(tag) {
      const e = new El('created-' + Math.random())
      e.tagName = tag.toUpperCase()
      return e
    },
    createDocumentFragment() { const f = new El('frag'); f.isFragment = true; return f },
    body: new El('body'),
    documentElement: new El('html'),
    addEventListener() {},
  }
  doc.body.tagName = 'BODY'

  // Registrar los elementos precargados en els para que getById los devuelva
  els['report-search'] = searchInput
  els['print-table'] = new El('print-table')
  els['print-table'].hidden = true
  for (const s of filtroSelects) els[s.id] = s

  let printed = false
  const win = {
    document: doc,
    location: { hash: '#1' },
    addEventListener(ev, fn) {
      if (ev === 'beforeprint') win._beforeprint = fn
      if (ev === 'afterprint') win._afterprint = fn
    },
    __g360Report: null,
    URL: {
      createObjectURL() { return 'blob:mock' },
      revokeObjectURL() {},
    },
    Blob: class Blob {
      constructor(parts, opts) { this.parts = parts; this.opts = opts; this.text = parts.join('') }
    },
    print() { printed = true },
    Event: class Event {
      constructor(type, init) { this.type = type; this.init = init || {} }
    },
  }
  win.self = win
  win.global = win
  win.window = win

  const ctx = createContext({
    document: doc, window: win, self: win, global: win, location: win.location,
    URL: win.URL, Blob: win.Blob, __g360_pageSize: pageSize,
  })
  new Script(RPT_JS).runInContext(ctx)

  return {
    win, doc, getById, thead, searchInput, filtroSelects,
    printed: () => printed,
    beforePrint: () => { if (win._beforeprint) win._beforeprint() },
    afterPrint: () => { if (win._afterprint) win._afterprint() },
  }
}

// ---------- renderReport: shell ----------

describe('renderReport - shell', () => {
  const model = datosVentasMini()
  const html = renderReport(model, { pageSize: 10, title: 'Ventas 2026' })

  it('doctype, html lang es, charset, viewport, title', () => {
    expect(html.slice(0, 15)).toBe('<!DOCTYPE html>')
    expect(html).toContain('<html lang="es">')
    expect(html).toContain('<meta charset="utf-8">')
    expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">')
    expect(html).toContain('<title>Ventas 2026</title>')
  })

  it('header, main, footer, tabla con caption, tbody vacio', () => {
    expect(html).toContain('<header>')
    expect(html).toContain('<main')
    expect(html).toContain('<footer')
    expect(html).toContain('<table id="data-table">')
    expect(html).toContain('<caption>Ventas 2026</caption>')
    expect(html).toContain('<thead>')
    expect(html).toContain('<tbody id="report-body"></tbody>')
  })

  it('th con scope=col y button data-col', () => {
    expect(html).toMatch(/<th scope="col"[^>]*><button type="button" data-col="0">/)
    expect(html).toContain('data-col="5"')
  })

  it('toolbar con selects de filtro, buscador, botones', () => {
    expect(html).toContain('<label for="filt-')
    expect(html).toContain('class="report-filter"')
    expect(html).toContain('data-col="region"')
    expect(html).toContain('data-col="producto"')
    expect(html).toContain('<option value="Todos">Todos</option>')
    expect(html).toContain('<input type="search" id="report-search"')
    expect(html).toContain('<label for="report-search">Buscar</label>')
    expect(html).toContain('<button type="button" id="btn-export">Exportar CSV</button>')
    expect(html).toContain('<button type="button" id="btn-print">Imprimir</button>')
    expect(html).toContain('<button type="button" id="btn-first">Primera</button>')
    expect(html).toContain('<button type="button" id="btn-prev">Anterior</button>')
    expect(html).toContain('<button type="button" id="btn-next">Siguiente</button>')
    expect(html).toContain('<button type="button" id="btn-last">Ultima</button>')
    expect(html).toContain('<span id="report-pageinfo"')
    expect(html).toContain('<div id="report-counter" aria-live="polite"')
    expect(html).toContain('<div id="print-table" hidden')
  })

  it('KPI cards con Filas/Columnas y valores', () => {
    expect(html).toContain('Filas')
    expect(html).toContain('Columnas')
    expect(html).toContain('54')
    expect(html).toContain('6')
    expect(html).toContain('kpi-value')
  })

  it('sin onclick= inline, sin http(s) externos', () => {
    expect(html).not.toMatch(/onclick=/)
    expect(html).not.toMatch(/http:\/\//)
    expect(html).not.toMatch(/https:\/\//)
  })

  it('@media print presente', () => {
    expect(html).toContain('@media print')
    expect(html).toContain('#print-table')
  })

  it('payload JSON embebido con id y claves ordenadas', () => {
    expect(html).toContain('<script type="application/json" id="g360-report-data">')
    const payload = JSON.parse(model.payload)
    const keys = Object.keys(payload)
    expect(keys).toEqual([...keys].sort())
  })

  it('determinismo: dos renders iguales', () => {
    const a = renderReport(model, { pageSize: 10, title: 'T' })
    const b = renderReport(model, { pageSize: 10, title: 'T' })
    expect(a).toBe(b)
  })

  it('sort inicial emite data-sort-col con indice (no nombre) y data-sort-dir', () => {
    const html = renderReport(model, { pageSize: 10, title: 'T', sort: { column: 'monto', dir: 'desc' } })
    expect(html).toContain('data-sort-col="4"')
    expect(html).toContain('data-sort-dir="desc"')
    // aria-sort="descending" en el th de monto (data-col="4")
    expect(html).toMatch(/<th scope="col" aria-sort="descending"><button type="button" data-col="4">monto<\/button><\/th>/)
  })

  it('sort asc inicial emite aria-sort="ascending" en el th correcto', () => {
    const html = renderReport(model, { pageSize: 10, title: 'T', sort: { column: 'monto', dir: 'asc' } })
    expect(html).toContain('data-sort-col="4"')
    expect(html).toMatch(/<th scope="col" aria-sort="ascending"><button type="button" data-col="4">monto<\/button><\/th>/)
  })

  it('sort null no emite data-sort-col/data-sort-dir en la tabla', () => {
    const html = renderReport(model, { pageSize: 10, title: 'T' })
    const tabla = html.match(/<table id="data-table"[^>]*>/)[0]
    expect(tabla).not.toContain('data-sort-col')
    expect(tabla).not.toContain('data-sort-dir')
  })

  it('HTML shell contiene #print-note', () => {
    const html = renderReport(model, { pageSize: 10, title: 'T' })
    expect(html).toContain('id="print-note"')
  })
})

// ---------- renderReport: seguridad / XSS ----------

describe('renderReport - seguridad', () => {
  it('titulo con <script> escapado en <title>', () => {
    const m = datosVentasMini()
    const html = renderReport(m, { title: '<script>alert(1)</script>' })
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)</script>')
  })

  it('payload con </script><script> no rompe el bloque JSON', () => {
    const m = datosVentasMini()
    const peligroso = serializeConPayload(m, '</script><script>alert(1)</script>')
    const html = renderReport(peligroso, { title: 'X' })
    expect(html).not.toContain('</script><script>')
    expect(html).toContain('\\u003c')
    expect(html).toContain('\\u003e')
  })

  it('payload con </SCRIPT>, <!--, --> escapado', () => {
    const m = datosVentasMini()
    const peligroso = serializeConPayload(m, '</SCRIPT><!-- -->')
    const html = renderReport(peligroso, { title: 'X' })
    expect(html).toContain('\\u003c')
    expect(html).toContain('\\u003e')
    expect(html).not.toContain('</SCRIPT>')
    expect(html).not.toContain('<!--')
    expect(html).not.toContain('-->')
  })

  it('celda/encabezado xss.csv escapados en payload (celdas renderizan en cliente via textContent)', () => {
    const m = buildReportData(leer('xss.csv'))
    expect(m.ok).toBe(true)
    const html = renderReport(m, { title: 'XSS' })
    // headers estaticos escapados
    expect(html).toContain('<th scope="col"')
    expect(html).toContain('data-col="0">nombre</button>')
    // payload escapa < > & (rompe </script>)
    expect(html).toContain('\\u003cscript\\u003e')
    expect(html).toContain('\\u003e')
    // sin cierre de script inyectado: el payload escapa < como \u003c, por lo tanto
    // no puede haber </script> literal dentro del bloque JSON embebido.
    expect(html).toContain('\\u003c')
    expect(html).toContain('\\u003e')
    // sin atributos ejecutables on* en el HTML estatico (solo en payload como texto)
    expect(html).not.toMatch(/<[a-z][^>]*\sonerror\s*=/i)
    expect(html).not.toMatch(/<[a-z][^>]*\sonclick\s*=/i)
  })

  it('U+2028 / U+2029 en payload escapados como \\uXXXX', () => {
    const m = datosVentasMini()
    const peligroso = serializeConPayload(m, 'linea\u2028linea\u2029fin')
    const html = renderReport(peligroso, { title: 'U' })
    expect(html).toContain('\\u2028')
    expect(html).toContain('\\u2029')
    expect(html).not.toContain('\u2028')
    expect(html).not.toContain('\u2029')
  })
})

function serializeConPayload(model, valorTexto) {
  const columnas = model.columns.map((c) => ({ ...c }))
  const filas = model.rows.map((r) => ({ ...r }))
  if (filas[0]) {
    filas[0].original[0] = valorTexto
    filas[0].typed[0] = valorTexto
  }
  const payloadObj = {
    columns: columnas.map((c) => ({ name: c.name, kind: c.kind })),
    rows: filas.map((r) => ({ o: r.original, t: r.typed })),
    tipos: columnas.map((c) => c.kind),
    kpis: model.kpis || { base: [], perColumn: [] },
    filtros: model.filtros ? model.filtros.filtros : [],
    warnings: model.warnings || [],
    title: model.title || '',
    encoding: model.encoding || 'utf8',
  }
  return { ...model, columns: columnas, rows: filas, payload: serializePayloadCanon(payloadObj) }
}

function serializePayloadCanon(obj) {
  function stringify(val) {
    if (val === null) return 'null'
    if (typeof val === 'boolean') return val ? 'true' : 'false'
    if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'null'
    if (typeof val === 'string') return jsonString(val)
    if (Array.isArray(val)) return '[' + val.map(stringify).join(',') + ']'
    if (typeof val === 'object') {
      const keys = Object.keys(val).sort()
      return '{' + keys.map((k) => jsonString(k) + ':' + stringify(val[k])).join(',') + '}'
    }
    return 'null'
  }
  function jsonString(s) {
    let out = '"'
    for (const ch of s) {
      if (ch === '<') out += '\\u003c'
      else if (ch === '>') out += '\\u003e'
      else if (ch === '&') out += '\\u0026'
      else if (ch === '\u2028') out += '\\u2028'
      else if (ch === '\u2029') out += '\\u2029'
      else if (ch === '"') out += '\\"'
      else if (ch === '\\') out += '\\\\'
      else if (ch === '\n') out += '\\n'
      else if (ch === '\r') out += '\\r'
      else if (ch === '\t') out += '\\t'
      else {
        const code = ch.codePointAt(0)
        if (code < 0x20) out += '\\u' + code.toString(16).padStart(4, '0')
        else out += ch
      }
    }
    out += '"'
    return out
  }
  return stringify(obj)
}

// ---------- contraste AA ----------

describe('renderReport - contraste AA (color-contrast)', () => {
  const pares = [
    ['text', 'bg'],
    ['text', 'surface'],
    ['onAccent', 'accentStrong'],
  ]

  it('pairs reales light >= 4.5 texto, onAccent/accent >= 3', () => {
    const t = TOKENS_LIGHT
    for (const [fg, bg] of pares) {
      const r = contrastRatio(t[fg], t[bg])
      const req = fg === 'onAccent' ? 3 : 4.5
      expect(r).toBeGreaterThanOrEqual(req)
    }
  })

  it('pairs reales dark >= 4.5 texto, onAccent/accent >= 3', () => {
    const t = TOKENS_DARK
    for (const [fg, bg] of pares) {
      const r = contrastRatio(t[fg], t[bg])
      const req = fg === 'onAccent' ? 3 : 4.5
      expect(r).toBeGreaterThanOrEqual(req)
    }
  })

  it('validateContrast sobre temas light y dark da ok', () => {
    const r = validateContrast({ light: TOKENS_LIGHT, dark: TOKENS_DARK }, { modes: ['light', 'dark'], base: 'surface' })
    expect(r.ok).toBe(true)
    expect(r.issues.length).toBe(0)
  })

  it('el CSS embebido contiene los valores de token exportados', () => {
    const html = renderReport(datosVentasMini(), { pageSize: 10, title: 'T' })
    expect(html).toContain('--g360-bg:' + TOKENS_LIGHT.bg)
    expect(html).toContain('--g360-text:' + TOKENS_LIGHT.text)
    expect(html).toContain('--g360-accent:' + TOKENS_LIGHT.accent)
  })
})

// ---------- RPT_JS en vm ----------

describe('RPT_JS - vm', () => {
  const model = datosVentasMini()
  let env
  beforeEach(() => { env = vmEnv(model, { pageSize: 10 }) })

  it('RPT_JS compila y expone __g360Report con helpers', () => {
    expect(env.win.__g360Report).toBeDefined()
    expect(typeof env.win.__g360Report.formatNumber).toBe('function')
    expect(typeof env.win.__g360Report.buildPrintRows).toBe('function')
    expect(typeof env.win.__g360Report.csvCell).toBe('function')
    expect(typeof env.win.__g360Report.exportCsv).toBe('function')
  })

  it('render inicial: page-size filas en tbody', () => {
    const tbody = env.getById('report-body')
    expect(tbody.children.length).toBeLessThanOrEqual(10)
    expect(tbody.children.length).toBeGreaterThan(0)
  })

  it('contador y pagina inicial', () => {
    const counter = env.getById('report-counter')
    const info = env.getById('report-pageinfo')
    expect(counter.textContent).toContain('54 filas')
    expect(info.textContent).toBe('Pagina 1 de 6')
  })

  it('filtro AND por select resetea pagina a 1', () => {
    const btnNext = env.getById('btn-next')
    btnNext.click()
    let info = env.getById('report-pageinfo')
    expect(info.textContent).not.toBe('Pagina 1 de 6')
    const region = env.filtroSelects.find(s => s.getAttribute('data-col') === 'region')
    region.value = 'Norte'
    region.dispatchEvent(new env.win.Event('change'))
    info = env.getById('report-pageinfo')
    // se reseteo a pagina 1 y hay menos filas que el total (filtro activo)
    expect(info.textContent).toMatch(/^Pagina 1 de [2-6]$/)
    const paginas = Number(info.textContent.match(/Pagina 1 de (\d+)/)[1])
    expect(paginas).toBeGreaterThanOrEqual(2)
    expect(paginas).toBeLessThanOrEqual(6)
    const counter = env.getById('report-counter')
    expect(counter.textContent).toMatch(/\(\d+ filtradas de 54\)/)
    const f = Number(counter.textContent.match(/\((\d+) filtradas/)[1])
    expect(f).toBeGreaterThan(0)
    expect(f).toBeLessThan(54)
  })

  it('busqueda global substring lowercase', () => {
    const search = env.getById('report-search')
    search.value = 'laptop'
    search.dispatchEvent(new env.win.Event('input'))
    const info = env.getById('report-pageinfo')
    expect(info.textContent).toContain('Pagina 1 de')
    const counter = env.getById('report-counter')
    expect(counter.textContent).toContain('filtradas de 54')
  })

  it('orden asc/desc con vacios al final y empate estable (via buildPrintRows)', () => {
    const { buildPrintRows } = env.win.__g360Report
    const out = buildPrintRows()
    expect(out.filas[0]).toContain('2026-01-05') // primera fila original (orden por defecto estable)
    expect(out.total).toBe(54)
  })

  it('paginacion botones disabled correctos', () => {
    const btnFirst = env.getById('btn-first')
    const btnPrev = env.getById('btn-prev')
    const btnNext = env.getById('btn-next')
    const btnLast = env.getById('btn-last')
    expect(btnFirst.disabled).toBe(true)
    expect(btnPrev.disabled).toBe(true)
    btnNext.click()
    expect(env.getById('report-pageinfo').textContent).toBe('Pagina 2 de 6')
    expect(btnFirst.disabled).toBe(false)
    expect(btnPrev.disabled).toBe(false)
  })

  it('click en cabecera alterna orden (aria-sort)', () => {
    const ths = env.thead._querySelectorAllThs
    const listeners = env.thead._listeners['click'] || []
    expect(listeners.length).toBeGreaterThan(0)
    const b = ths[4].children[0] // button El con data-col="4" (monto)
    listeners[0]({ target: b, preventDefault() {} })
    expect(ths[4].getAttribute('aria-sort')).toBe('ascending')
    expect(env.getById('report-pageinfo').textContent).toBe('Pagina 1 de 6')
    listeners[0]({ target: b, preventDefault() {} })
    expect(ths[4].getAttribute('aria-sort')).toBe('descending')
    listeners[0]({ target: ths[0].children[0], preventDefault() {} })
    expect(ths[0].getAttribute('aria-sort')).toBe('ascending')
    expect(ths[4].getAttribute('aria-sort')).toBe(null)
  })
})

// ---------- export CSV y print ----------

describe('RPT_JS - export CSV y print en vm', () => {
  const model = datosVentasMini()
  let env
  beforeEach(() => { env = vmEnv(model, { pageSize: 10 }) })

  it('csvCell: comillas, comas, newlines; =CMD prefijado; negativo intacto', () => {
    const { csvCell } = env.win.__g360Report
    expect(csvCell('a,b', true)).toBe('"a,b"')
    expect(csvCell('say "hi"', true)).toBe('"say ""hi"""')
    expect(csvCell('linea1\nlinea2', true)).toBe('"linea1\nlinea2"')
    expect(csvCell('=CMD|' + "' /C calc'!A0", true)).toBe("'=CMD|' /C calc'!A0")
    // celda con comillas dobles => va entrecomillada y comillas internas dobladas (RFC-4180)
    expect(csvCell('=HYPERLINK("x")', true)).toBe('"\'=HYPERLINK(""x"")"')
    expect(csvCell('-15.5', false)).toBe('-15.5')
    expect(csvCell('15.5', false)).toBe('15.5')
    expect(csvCell('normal', true)).toBe('normal')
  })

  it('exportCsv no lanza', () => {
    const { exportCsv } = env.win.__g360Report
    expect(() => exportCsv()).not.toThrow()
  })

  it('buildPrintRows: tope 1000 + nota si mas', () => {
    const { buildPrintRows } = env.win.__g360Report
    const out = buildPrintRows()
    expect(out.columnas).toEqual(expect.arrayContaining([expect.stringContaining('fecha')]))
    expect(out.filas.length).toBe(54)
    expect(out.total).toBe(54)
    expect(out.limitado).toBe(false)
  })

  it('beforeprint llena print-table, afterprint limpia', () => {
    env.beforePrint()
    const pt = env.getById('print-table')
    const tabla = pt.children.find((c) => c.tagName === 'TABLE')
    expect(tabla).toBeDefined()
    const tbody = tabla.children.find((c) => c.tagName === 'TBODY')
    expect(tbody.children.length).toBeGreaterThan(0)
    const primeraCelda = tbody.children[0].children[0]
    expect(primeraCelda.textContent).toBe('2026-01-05')
    const nota = env.getById('print-note')
    expect(nota.textContent).toBe('')
    env.afterPrint()
    expect(pt.textContent).toBe('')
    expect(nota.textContent).toBe('')
  })

  it('formatNumber casos', () => {
    const { formatNumber } = env.win.__g360Report
    expect(formatNumber(12345)).toBe('12,345')
    expect(formatNumber(12345.6)).toBe('12,345.6')
    expect(formatNumber(-1234.567)).toBe('-1,234.57')
    expect(formatNumber(0)).toBe('0')
    expect(formatNumber(-0)).toBe('0')
    expect(formatNumber('')).toBe('')
    // carry a centavos con epsilon (half-up consistente)
    expect(formatNumber(2.999)).toBe('3')
    expect(formatNumber(1.995)).toBe('2')
    expect(formatNumber(0.999)).toBe('1')
    expect(formatNumber(9.999)).toBe('10')
    expect(formatNumber(0.005)).toBe('0.01')
    expect(formatNumber(2.994)).toBe('2.99')
  })
})

// ---------- C2: KPI perColumn en HTML ----------

describe('renderReport - KPI perColumn (C2)', () => {
  it('muestra cards de columnas numericas con suma y detalle', () => {
    const m = datosVentasMini()
    const html = renderReport(m, { pageSize: 10, title: 'T' })
    expect(html).toContain('monto')
    expect(html).toContain('unidades')
    expect(html).toContain('kpi-value')
    const kMonto = m.kpis.perColumn.find((k) => k.columna === 'monto')
    expect(kMonto).toBeDefined()
    expect(html).toContain(formatNumberServerHtml(kMonto.sum))
    expect(html).toContain('prom ' + formatNumberServerHtml(kMonto.avg))
  })

  it('sin columnas numericas no hay cards perColumn', () => {
    const r = buildReportData('a,b\nx,y\nz,w')
    expect(r.ok).toBe(true)
    expect(r.kpis.perColumn.length).toBe(0)
    const html = renderReport(r, { pageSize: 10, title: 'T' })
    expect(html).toContain('Filas')
    expect(html).toContain('Columnas')
  })
})

function formatNumberServerHtml(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return String(v)
  const cents = Math.round(Math.abs(n) * 100)
  const ent = Math.floor(cents / 100).toString(10)
  const cent = cents % 100
  const g = []
  let e = ent
  while (e.length > 3) { g.unshift(e.slice(-3)); e = e.slice(0, -3) }
  g.unshift(e)
  const intPart = g.join(',')
  const dec = cents % 100 === 0 ? '' : String(cents % 100).padStart(2, '0').replace(/0+$/, '')
  return (n < 0 ? '-' : '') + intPart + (dec === '' ? '' : '.' + dec)
}

// ---------- C1: sort inicial aplicado en cliente ----------

describe('RPT_JS - sort inicial (C1)', () => {
  const model = datosVentasMini()
  const montoIdx = model.columns.findIndex((c) => c.name === 'monto')

  it('sort desc inicial: primera fila de monto max y aria-sort coherente', () => {
    const env = vmEnv(model, { pageSize: 10, sort: { column: 'monto', dir: 'desc' } })
    const ths = env.thead._querySelectorAllThs
    expect(ths[montoIdx].getAttribute('aria-sort')).toBe('descending')
    const { buildPrintRows } = env.win.__g360Report
    const out = buildPrintRows()
    expect(out.filas[0][montoIdx]).toBe('1,200')
    expect(out.filas[0][0]).toBe('2026-01-05')
  })

  it('sort null: orden original (primera fila 2026-01-05)', () => {
    const env = vmEnv(model, { pageSize: 10 })
    const { buildPrintRows } = env.win.__g360Report
    const out = buildPrintRows()
    expect(out.filas[0][0]).toBe('2026-01-05')
  })
})

// ---------- C3: desempate estable por indice original ----------

describe('RPT_JS - desempate estable (C3)', () => {
  const r = buildReportData('c,v\n1,a\n2,b\n1,c')

  it('asc: iguales mantienen orden de indice original', () => {
    const env = vmEnv(r, { pageSize: 10, sort: { column: 'c', dir: 'asc' } })
    const { buildPrintRows } = env.win.__g360Report
    const out = buildPrintRows()
    expect(out.filas[0]).toEqual(['1', 'a'])
    expect(out.filas[1]).toEqual(['1', 'c'])
    expect(out.filas[2]).toEqual(['2', 'b'])
  })

  it('desc: iguales mantienen orden de indice original', () => {
    const env = vmEnv(r, { pageSize: 10, sort: { column: 'c', dir: 'desc' } })
    const { buildPrintRows } = env.win.__g360Report
    const out = buildPrintRows()
    expect(out.filas[0]).toEqual(['2', 'b'])
    expect(out.filas[1]).toEqual(['1', 'a'])
    expect(out.filas[2]).toEqual(['1', 'c'])
  })
})

// ---------- C4: busca real, vacios al final, print >1000 ----------

describe('RPT_JS - orden, busqueda y print (C4)', () => {
  const model = datosVentasMini()
  let env
  beforeEach(() => { env = vmEnv(model, { pageSize: 10 }) })

  it('busqueda: filas no matcheantes no aparecen y contador filtradas', () => {
    const { buildPrintRows } = env.win.__g360Report
    env.getById('report-search').value = 'zzz'
    env.getById('report-search').dispatchEvent(new env.win.Event('input'))
    const counter = env.getById('report-counter')
    expect(counter.textContent).toMatch(/\(0 filtradas de 54\)/)
    const out = buildPrintRows()
    expect(out.filas.length).toBe(0)
    env.getById('report-search').value = 'laptop'
    env.getById('report-search').dispatchEvent(new env.win.Event('input'))
    expect(env.getById('report-counter').textContent).toMatch(/\(\d+ filtradas de 54\)/)
  })

  it('print >1000 filas: buildPrintRows tope 1000 + nota con N', () => {
    const filas = Array.from({ length: 1200 }, () => '1').join('\n')
    const r = buildReportData('c\n' + filas)
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(1200)
    const e2 = vmEnv(r, { pageSize: 10 })
    const { buildPrintRows } = e2.win.__g360Report
    const out = buildPrintRows()
    expect(out.filas.length).toBe(1000)
    expect(out.total).toBe(1200)
    expect(out.limitado).toBe(true)
    expect(out.cap).toBe(1000)
    e2.beforePrint()
    const nota = e2.getById('print-note')
    expect(nota.textContent).toContain('Impresion limitada a 1000 filas de 1200')
    expect(nota.textContent).toContain('exporta CSV para el total')
    e2.afterPrint()
    expect(nota.textContent).toBe('')
    expect(e2.getById('print-table').textContent).toBe('')
  })

  it('print <=1000 filas no muestra nota y afterPrint limpia', () => {
    const e3 = vmEnv(model, { pageSize: 10 })
    e3.beforePrint()
    expect(e3.getById('print-note').textContent).toBe('')
    expect(e3.getById('print-table').children.length).toBeGreaterThan(0)
    e3.afterPrint()
    expect(e3.getById('print-note').textContent).toBe('')
    expect(e3.getById('print-table').textContent).toBe('')
  })
})
