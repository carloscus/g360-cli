/**
 * @file report-html.js
 * Render puro (sin IO, determinista) de un modelo de reporte a HTML autocontenido.
 *
 * Entrada: modelo de `report-data.js` (resultado de buildReportData), con:
 *   { columns:[{name,kind}], rows:[{original:[],typed:[]}], kpis:{base,perColumn},
 *     filtros:[{columna,valores}], payload:string (JSON canonico), bytes:number,
 *     title:string }
 * Salida: string HTML completo (<!DOCTYPE html>... </html>) con:
 *   - CSS inline (tokens --g360-* v2, light default + prefers-color-scheme dark,
 *     mobile-first, @media print).
 *   - Shell estatica: header, main (KPIs, toolbar, tabla thead estatica + tbody vacio),
 *     paginacion, #print-table oculto, footer G360.
 *   - <script type="application/json" id="g360-report-data"> con payload canonico
 *     escapado (E6).
 *   - <script> inline con RPT_JS (logica de cliente sin Node globals).
 *
 * Exporta: renderReport, RPT_JS, escText, escAttr, escapeJsonScript.
 * Determinista: sin Date, Math.random, performance.now, Intl, toLocaleString.
 */

export function escText(s) {
  return String(s === '' ? s : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function escAttr(s) {
  return escText(String(s));
}

/**
 * Escapa un string para insertar dentro de <script type="application/json">.
 * Rompe </script>, <!--, --> y escapa < > & U+2028 U+2029 como \uXXXX.
 */
function escapeJsonScript(s) {
  return String(s)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Sanitiza nombre base para nombre de archivo CSV (E6). */
function sanitizeBase(base) {
  const s = String(base === undefined || base === null ? '' : base);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') ||
        (ch >= '0' && ch <= '9') || ch === '.' || ch === '_' || ch === '-') {
      out += ch;
    }
  }
  return out || 'reporte';
}

/** Tokens v2 (mismo nombre de roles que slides-html.js). */
const TOKENS_LIGHT = {
  bg: '#ffffff', surface: '#f3f5f9', border: '#e3e8f0',
  text: '#0f172a', textMuted: '#475569',
  accent: '#047857', accentStrong: '#047857', accentBright: '#34d399',
  accentSoft: '#ecfdf5', onAccent: '#ffffff',
  success: '#15803d', warning: '#b45309', error: '#dc2626', info: '#0369a1',
};
const TOKENS_DARK = {
  bg: '#0b1220', surface: '#151e2e', border: '#2a3547',
  text: '#f0f4f8', textMuted: '#94a3b8',
  accent: '#047857', accentStrong: '#047857', accentBright: '#34d399',
  accentSoft: '#ecfdf5', onAccent: '#ffffff',
  success: '#15803d', warning: '#b45309', error: '#dc2626', info: '#0369a1',
};

function cssVars(tokens) {
  const p = [];
  for (const [k, v] of Object.entries(tokens)) {
    p.push('--g360-' + k + ':' + v);
  }
  return p.join(';');
}

const CSS = `
:root{${cssVars(TOKENS_LIGHT)}}
*,*:before,*:after{box-sizing:border-box}
html{scroll-behavior:smooth}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--g360-bg);color:var(--g360-text);
font-family:var(--g360-font);line-height:1.5}
:root{--g360-font:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
--g360-fontmono:ui-monospace,SFMono-Regular,Consolas,monospace;}
header{padding:16px 20px;border-bottom:1px solid var(--g360-border);
background:var(--g360-surface)}
.report-title{margin:0;font-size:1.25rem;font-weight:700;color:var(--g360-text)}
.report-sub{margin:2px 0 0 0;font-size:0.9rem;color:var(--g360-textmuted);white-space:pre}
.main{max-width:1200px;margin:0 auto;padding:16px 20px}
.kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));
gap:10px;margin-bottom:14px}
.kpi-card{border:1px solid var(--g360-border);border-radius:8px;padding:10px 12px;
background:var(--g360-bg)}
.kpi-card .kpi-value{font-size:1.5rem;font-weight:700;color:var(--g360-accent)}
.kpi-card .kpi-label{font-size:0.85rem;color:var(--g360-textmuted)}
.kpi-num{font-family:var(--g360-fontmono);font-size:0.95rem;color:var(--g360-text)}
.toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}
.toolbar label{font-size:0.9rem;color:var(--g360-textmuted);margin-right:6px}
.toolbar select{background:var(--g360-bg);border:1px solid var(--g360-border);
color:var(--g360-text);border-radius:6px;padding:6px 10px;font-size:0.9rem}
.toolbar input[type="search"]{background:var(--g360-bg);border:1px solid var(--g360-border);
color:var(--g360-text);border-radius:6px;padding:6px 10px;font-size:0.9rem;min-width:160px}
.toolbar button{background:var(--g360-accentstrong);color:var(--g360-onaccent);
border:none;border-radius:6px;padding:6px 12px;font-size:0.9rem;cursor:pointer}
.toolbar button:focus-visible{outline:2px solid var(--g360-accentstrong)}
.table-wrap{overflow-x:auto;border:1px solid var(--g360-border);border-radius:8px}
table{width:100%;border-collapse:collapse}
caption{caption-side:top;text-align:left;font-size:0.9rem;color:var(--g360-textmuted);
padding:4px 0}
th,td{border:1px solid var(--g360-border);padding:6px 10px;text-align:left;
font-size:0.95rem}
th{background:var(--g360-surface);color:var(--g360-text)}
th button{background:none;border:none;width:100%;text-align:left;color:inherit;
font:inherit;padding:0;cursor:pointer}
th button:focus-visible{outline:2px solid var(--g360-accent)}
tbody td{background:var(--g360-bg)}
.pagination{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:10px}
.pagination button{background:var(--g360-bg);border:1px solid var(--g360-border);
color:var(--g360-text);border-radius:6px;padding:6px 10px;font-size:0.9rem;cursor:pointer}
.pagination button:focus-visible{outline:2px solid var(--g360-accent)}
.pagination button[disabled]{opacity:.5;cursor:default}
.pagination .page-info{font-size:0.9rem;color:var(--g360-textmuted)}
#print-table{display:none}
.print-note{display:none;font-size:0.9rem;color:#666;margin:6px 0}
footer{padding:12px 20px;border-top:1px solid var(--g360-border);
background:var(--g360-surface);font-size:0.8125rem;color:var(--g360-textmuted);text-align:right}
@media (prefers-color-scheme:dark){
:root{--g360-bg:#0b1220;--g360-surface:#151e2e;--g360-border:#2a3547;
--g360-text:#f0f4f8;--g360-textmuted:#94a3b8}
.kpi-card{background:var(--g360-surface)}
tbody td{background:var(--g360-surface)}
.pagination button{background:var(--g360-surface)}
}
@media print{
body{background:#ffffff !important;color:#000000 !important;overflow:auto}
.print-note{display:block}
.toolbar,.pagination,.report-sub{display:none !important}
#print-table{display:table !important;width:100%;border-collapse:collapse}
table#data-table{display:none !important}
.table-wrap{border:none}
th,td{border:1px solid #000000}
}
`;

export const RPT_JS = `
(function(){
  'use strict';

  var EL = function(id){return document.getElementById(id);};
  var ESC = function(s){
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  };

  // ---------------- payload ----------------
  var raw = EL('g360-report-data');
  var model = raw ? JSON.parse(raw.textContent || '') : null;
  var columns = model && model.columns ? model.columns : [];
  var rows = model && model.rows ? model.rows : [];
  var kinds = model && model.tipos ? model.tipos : [];
  var baseName = model && model.title ? String(model.title) : 'reporte';
  var pageSize = 25;
  var psEl = EL('g360-page-size');
  if (psEl && psEl.textContent) { pageSize = parseInt(psEl.textContent, 10) || 25; }
  if (typeof __g360_pageSize !== 'undefined' && __g360_pageSize) { pageSize = __g360_pageSize; }

  // Orden inicial desde data-sort-col/data-sort-dir del table (emitido por renderReport)
  var initialSortCol = null;
  var initialSortDir = 'asc';
  var tbl = EL('data-table');
  if (tbl) {
    var scAttr = tbl.getAttribute('data-sort-col');
    var sdAttr = tbl.getAttribute('data-sort-dir');
    if (scAttr) {
      initialSortCol = Number(scAttr);
      if (sdAttr === 'asc' || sdAttr === 'desc') initialSortDir = sdAttr;
    }
  }

  // ---------------- estado ----------------
  var state = {
    page: 1,
    sortCol: initialSortCol,
    sortDir: initialSortDir,
    filters: {},
    query: '',
  };

  // precomputar searchText por fila (join lowercase con \u0000)
  var searchTexts = [];
  for (var ri = 0; ri < rows.length; ri++) {
    var parts = [];
    for (var ci = 0; ci < columns.length; ci++) {
      parts.push(String(rows[ri].o[ci] || '').toLowerCase());
    }
    searchTexts[ri] = parts.join('\\u0000');
  }

  // ---------------- utilidades numericas ----------------
  function formatNumber(v) {
    if (v === null || v === undefined || v === '') return '';
    var n = Number(v);
    if (!Number.isFinite(n)) return String(v);
    if (Object.is(n, -0)) n = 0;
    var neg = n < 0;
    var m = Math.abs(n);
    var cents = Math.round((m + Number.EPSILON) * 100);
    var entero = Math.floor(cents / 100).toString(10);
    var cent = cents % 100;
    var grupos = [];
    while (entero.length > 3) {
      grupos.unshift(entero.slice(-3));
      entero = entero.slice(0, -3);
    }
    grupos.unshift(entero);
    var intPart = grupos.join(',');
    var decPart = cent === 0 ? '' : String(cent).padStart(2, '0').replace(/0+$/, '');
    return (neg ? '-' : '') + intPart + (decPart === '' ? '' : '.' + decPart);
  }

  function cellDisplayValue(colIdx, valOrig) {
    var kind = kinds[colIdx];
    if (kind === 'number') {
      var n = Number(valOrig);
      if (Number.isFinite(n)) return formatNumber(n);
      return valOrig;
    }
    return valOrig;
  }

  // ---------------- filtrado / ordenado ----------------
  function computeIndices() {
    var idx = [];
    for (var i = 0; i < rows.length; i++) idx.push(i);
    var q = state.query;
    var filt = state.filters;
    var filCols = Object.keys(filt);
    var pass = [];
    for (var pi = 0; pi < idx.length; pi++) {
      var ri = idx[pi];
      var ok = true;
      if (q) {
        var st = searchTexts[ri];
        if (st.indexOf(q) === -1) ok = false;
      }
      if (ok && filCols.length) {
        for (var fi = 0; fi < filCols.length; fi++) {
          var colName = filCols[fi];
          var ci = colIndexOf(colName);
          if (ci === -1) continue;
          var val = String(rows[ri].o[ci] || '');
          if (filt[colName] !== 'Todos' && val !== filt[colName]) { ok = false; break; }
        }
      }
      if (ok) pass.push(ri);
    }
    // orden
    if (state.sortCol !== null) {
      var sc = state.sortCol;
      var dir = state.sortDir === 'desc' ? -1 : 1;
      pass.sort(function(a, b) {
        var va = rows[a].t[sc];
        var vb = rows[b].t[sc];
        var emptyA = (va === '' || va === null || va === undefined);
        var emptyB = (vb === '' || vb === null || vb === undefined);
        if (emptyA && emptyB) return a - b; // estable por indice original
        if (emptyA) return 1; // vacios al final
        if (emptyB) return -1;
        var cmp;
        var kind = kinds[sc];
        if (kind === 'number') {
          var na = Number(va); var nb = Number(vb);
          if (na < nb) cmp = -1; else if (na > nb) cmp = 1; else cmp = 0;
        } else if (kind === 'date') {
          var sa = String(va); var sb = String(vb);
          if (sa < sb) cmp = -1; else if (sa > sb) cmp = 1; else cmp = 0;
        } else {
          var ta = String(va); var tb = String(vb);
          if (ta < tb) cmp = -1; else if (ta > tb) cmp = 1; else cmp = 0;
        }
        return cmp !== 0 ? dir * cmp : a - b;
      });
    }
    return pass;
  }

  function colIndexOf(name) {
    for (var i = 0; i < columns.length; i++) if (columns[i].name === name) return i;
    return -1;
  }

  // ---------------- render ----------------
  var TBody = EL('report-body');
  var Counter = EL('report-counter');
  var PageInfo = EL('report-pageinfo');
  var BtnFirst = EL('btn-first');
  var BtnPrev = EL('btn-prev');
  var BtnNext = EL('btn-next');
  var BtnLast = EL('btn-last');

  function renderTable() {
    var indices = computeIndices();
    var total = rows.length;
    var filtrados = indices.length;
    var paginas = Math.max(1, Math.ceil(filtrados / pageSize));
    if (state.page < 1) state.page = 1;
    if (state.page > paginas) state.page = paginas;
    var inicio = (state.page - 1) * pageSize;
    var fin = Math.min(inicio + pageSize, filtrados);
    var pageRows = [];
    for (var pi = inicio; pi < fin; pi++) pageRows.push(indices[pi]);

    // tbody
    TBody.textContent = '';
    var frag = document.createDocumentFragment();
    for (var pi = 0; pi < pageRows.length; pi++) {
      var ri = pageRows[pi];
      var tr = document.createElement('tr');
      for (var ci = 0; ci < columns.length; ci++) {
        var td = document.createElement('td');
        td.textContent = cellDisplayValue(ci, rows[ri].o[ci]);
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    }
    TBody.appendChild(frag);

    // contador aria-live
    Counter.textContent = filtrados + ' filas (' + filtrados + ' filtradas de ' + total + ')';
    Counter.setAttribute('aria-live', 'polite');

    // pagina info y botones
    PageInfo.textContent = 'Pagina ' + state.page + ' de ' + paginas;
    BtnFirst.disabled = (state.page <= 1);
    BtnPrev.disabled = (state.page <= 1);
    BtnNext.disabled = (state.page >= paginas);
    BtnLast.disabled = (state.page >= paginas);

    // aria-sort en headers
    var ths = document.querySelectorAll('#data-table thead th');
    ths.forEach(function(th, ci) {
      var btn = th.querySelector('button');
      if (!btn) return;
      if (ci === state.sortCol) {
        btn.setAttribute('aria-sort', state.sortDir === 'asc' ? 'ascending' : 'descending');
        th.setAttribute('aria-sort', state.sortDir === 'asc' ? 'ascending' : 'descending');
      } else {
        btn.removeAttribute('aria-sort');
        th.removeAttribute('aria-sort');
      }
    });
  }

  function resetPage() { state.page = 1; renderTable(); }

  // listeners de cabecera (orden)
  var thead = document.querySelector('#data-table thead');
  if (thead) {
    thead.addEventListener('click', function(e) {
      var btn = e.target.closest ? e.target.closest('button') : null;
      if (!btn) return;
      var ci = Number(btn.getAttribute('data-col'));
      if (isNaN(ci)) return;
      if (state.sortCol === ci) {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
      } else {
        state.sortCol = ci;
        state.sortDir = 'asc';
      }
      resetPage();
    });
  }

  // filtros y busqueda
  var filterSelects = document.querySelectorAll('.report-filter');
  filterSelects.forEach(function(sel) {
    sel.addEventListener('change', function() {
      var colName = sel.getAttribute('data-col');
      state.filters[colName] = sel.value;
      resetPage();
    });
  });
  var searchInput = EL('report-search');
  if (searchInput) {
    searchInput.addEventListener('input', function() {
      state.query = String(searchInput.value || '').toLowerCase();
      resetPage();
    });
  }

  // paginacion
  BtnFirst.addEventListener('click', function(){ state.page = 1; renderTable(); });
  BtnPrev.addEventListener('click', function(){ if (state.page > 1) { state.page--; renderTable(); } });
  BtnNext.addEventListener('click', function(){ var idx = computeIndices(); var pag = Math.max(1, Math.ceil(idx.length / pageSize)); if (state.page < pag) { state.page++; renderTable(); } });
  BtnLast.addEventListener('click', function(){ var idx = computeIndices(); var pag = Math.max(1, Math.ceil(idx.length / pageSize)); state.page = pag; renderTable(); });

  function sanitizeBase(base) {
    var s = String(base === undefined || base === null ? '' : base);
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') ||
          (ch >= '0' && ch <= '9') || ch === '.' || ch === '_' || ch === '-') {
        out += ch;
      }
    }
    return out || 'reporte';
  }

  // ---------------- export CSV (cliente, RFC-4180) ----------------
  function csvCell(val, isTextCol) {
    var s = String(val === null || val === undefined ? '' : val);
    var debePrefijo = isTextCol && /^[=+\-@\\t\\r]/.test(s);
    if (debePrefijo) s = "'" + s;
    var necesitaComillas = /[",\\n\\r]/.test(s);
    if (necesitaComillas) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportCsv() {
    var indices = computeIndices();
    var lineas = [];
    // cabecera
    var cab = [];
    for (var ci = 0; ci < columns.length; ci++) cab.push(csvCell(columns[ci].name, true));
    lineas.push(cab.join(','));
    // datos (originales, orden filtrado)
    for (var pi = 0; pi < indices.length; pi++) {
      var ri = indices[pi];
      var fila = [];
      for (var ci = 0; ci < columns.length; ci++) {
        var kind = kinds[ci];
        var isText = (kind !== 'number');
        fila.push(csvCell(rows[ri].o[ci], isText));
      }
      lineas.push(fila.join(','));
    }
    var csv = lineas.join('\\r\\n') + '\\r\\n';
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = sanitizeBase(baseName) + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  var btnExport = EL('btn-export');
  if (btnExport) btnExport.addEventListener('click', exportCsv);

  // ---------------- print ----------------
  var PrintTable = EL('print-table');
  var PrintNote = EL('print-note');
  var PRINT_CAP = 1000;

  function buildPrintRows() {
    var indices = computeIndices();
    var total = indices.length;
    var tomar = Math.min(total, PRINT_CAP);
    var filas = [];
    for (var pi = 0; pi < tomar; pi++) {
      var ri = indices[pi];
      var fila = [];
      for (var ci = 0; ci < columns.length; ci++) {
        fila.push(cellDisplayValue(ci, rows[ri].o[ci]));
      }
      filas.push(fila);
    }
    return {
      columnas: columns.map(function(c) { return c.name; }),
      filas: filas,
      total: total,
      limitado: total > PRINT_CAP,
      cap: PRINT_CAP,
    };
  }

  function doPrint() {
    if (!PrintTable) return;
    var res = buildPrintRows();
    PrintTable.textContent = '';
    var tabla = document.createElement('table');
    tabla.setAttribute('id', 'print-table-inner');
    tabla.setAttribute('border', '1');
    tabla.setAttribute('cellspacing', '0');
    tabla.setAttribute('cellpadding', '4');
    var thead = document.createElement('thead');
    var trHead = document.createElement('tr');
    for (var ci = 0; ci < res.columnas.length; ci++) {
      var th = document.createElement('th');
      th.textContent = res.columnas[ci];
      trHead.appendChild(th);
    }
    thead.appendChild(trHead);
    tabla.appendChild(thead);
    var tbody = document.createElement('tbody');
    for (var pi = 0; pi < res.filas.length; pi++) {
      var tr = document.createElement('tr');
      for (var ci = 0; ci < columns.length; ci++) {
        var td = document.createElement('td');
        td.textContent = res.filas[pi][ci];
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    tabla.appendChild(tbody);
    PrintTable.appendChild(tabla);
    if (PrintNote) {
      PrintNote.textContent = res.limitado
        ? 'Impresion limitada a ' + res.cap + ' filas de ' + res.total + '; exporta CSV para el total'
        : '';
    }
    window.print();
  }
  function afterPrint() {
    if (PrintTable) PrintTable.textContent = '';
    if (PrintNote) PrintNote.textContent = '';
  }

  var btnPrint = EL('btn-print');
  if (btnPrint) btnPrint.addEventListener('click', doPrint);
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('beforeprint', doPrint);
    window.addEventListener('afterprint', afterPrint);
  }

  // ---------------- init ----------------
  renderTable();
  window.__g360Report = {
    formatNumber: formatNumber,
    buildPrintRows: buildPrintRows,
    csvCell: csvCell,
    exportCsv: exportCsv,
    renderTable: renderTable,
  };
})();
`;

function renderReport(model, opts = {}) {
  const { pageSize = 25, sort, title, base } = opts;
  const docTitle = escAttr(title || model.title || 'Reporte');
  const baseName = base || model.title || 'reporte';
  const safeBase = sanitizeBase(baseName);

  // KPI cards: base (Filas/Columnas) + perColumn (suma formateada + detalle)
  let kpiHtml = '';
  const kpisBase = model.kpis && model.kpis.base ? model.kpis.base : [];
  for (const k of kpisBase) {
    let valor = String(k.value);
    if (typeof k.value === 'number') valor = formatNumberServer(k.value);
    kpiHtml += `<div class="kpi-card"><div class="kpi-value">${escText(valor)}</div><div class="kpi-label">${escText(k.label)}</div></div>`;
  }
  const perColumn = model.kpis && model.kpis.perColumn ? model.kpis.perColumn : [];
  for (const k of perColumn) {
    const suma = typeof k.sum === 'number' ? formatNumberServer(k.sum) : String(k.sum);
    const det = 'prom ' + formatNumberServer(k.avg) + ' | min ' + formatNumberServer(k.min) + ' | max ' + formatNumberServer(k.max) + ' | n ' + k.n;
    kpiHtml += `<div class="kpi-card"><div class="kpi-value">${escText(suma)}</div><div class="kpi-label">${escText(k.columna)}</div><div class="kpi-num" title="${escText(det)}">${escText(det)}</div></div>`;
  }

  // Filtros
  let filtrosHtml = '';
  const filtros = model.filtros && model.filtros.filtros ? model.filtros.filtros : [];
  for (const f of filtros) {
    let optsHtml = '<option value="Todos">Todos</option>';
    for (const v of f.valores) {
      optsHtml += `<option value="${escAttr(v)}">${escText(v)}</option>`;
    }
    filtrosHtml += `<label for="filt-${escAttr(f.columna)}">${escText(f.columna)}</label><select id="filt-${escAttr(f.columna)}" class="report-filter" data-col="${escAttr(f.columna)}">${optsHtml}</select>`;
  }

  // Cabecera tabla
  let theadHtml = '<tr>';

  // data-sort-col emite el INDICE de columna (no el nombre) para que RPT_JS
  // haga Number(scAttr) sin romper el orden inicial en el HTML real.
  let sortColAttr = '';
  let sortDirAttr = '';
  if (sort) {
    const sci = model.columns.findIndex((c) => c.name === sort.column);
    if (sci >= 0) {
      sortColAttr = ' data-sort-col="' + escAttr(String(sci)) + '"';
      sortDirAttr = ' data-sort-dir="' + escAttr(sort.dir) + '"';
    }
  }
  for (let i = 0; i < model.columns.length; i++) {
    const col = model.columns[i];
    const dir = sort && sort.column === col.name ? (sort.dir === 'desc' ? 'descending' : 'ascending') : 'none';
    theadHtml += `<th scope="col" aria-sort="${dir}"><button type="button" data-col="${i}">${escText(col.name)}</button></th>`;
  }
  theadHtml += '</tr>';

  // payload JSON embebido (E6): escapar para contexto de script JSON
  const payloadEsc = escapeJsonScript(model.payload || '');

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${docTitle}</title>
<style>${CSS}</style>
</head>
<body>
<header>
<h1 class="report-title">${escText(title || model.title || 'Reporte')}</h1>
<div class="report-sub">${escText(model.columns.length + ' columnas - ' + model.numDataRows + ' filas')}</div>
</header>
<main class="main">
<div class="kpi-grid">${kpiHtml}</div>
<div class="toolbar">
${filtrosHtml}
<label for="report-search">Buscar</label>
<input type="search" id="report-search" placeholder="Buscar en todas las columnas">
<button type="button" id="btn-export">Exportar CSV</button>
<button type="button" id="btn-print">Imprimir</button>
</div>
<div class="table-wrap">
<table id="data-table"${sortColAttr}${sortDirAttr}>
<caption>${escText(title || model.title || 'Reporte')}</caption>
<thead>${theadHtml}</thead>
<tbody id="report-body"></tbody>
</table>
</div>
<div class="pagination">
<button type="button" id="btn-first">Primera</button>
<button type="button" id="btn-prev">Anterior</button>
<span id="report-pageinfo" class="page-info">Pagina 1 de 1</span>
<button type="button" id="btn-next">Siguiente</button>
<button type="button" id="btn-last">Ultima</button>
</div>
<div id="report-counter" aria-live="polite">0 filas (0 filtradas de 0)</div>
<div id="print-table" hidden aria-hidden="true"></div>
<div id="print-note" class="print-note" aria-hidden="true"></div>
</main>
<footer>G360 - Reporte generado sin servidor. ${escText(safeBase)}</footer>
<span id="g360-page-size" style="display:none">${pageSize}</span>
<script type="application/json" id="g360-report-data">${payloadEsc}</script>
<script>${RPT_JS}</script>
</body>
</html>
`;
}

/** Formato numero puro (uso en servidor, mismo algoritmo que RPT_JS). */
function formatNumberServer(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  if (Object.is(n, -0)) return '0';
  const neg = n < 0;
  let m = Math.abs(n);
  const cents = Math.round((m + Number.EPSILON) * 100);
  let entero = Math.floor(cents / 100).toString(10);
  const cent = cents % 100;
  const grupos = [];
  while (entero.length > 3) {
    grupos.unshift(entero.slice(-3));
    entero = entero.slice(0, -3);
  }
  grupos.unshift(entero);
  let intPart = grupos.join(',');
  const decPart = cent === 0 ? '' : String(cent).padStart(2, '0').replace(/0+$/, '');
  return (neg ? '-' : '') + intPart + (decPart === '' ? '' : '.' + decPart);
}

export { renderReport, TOKENS_LIGHT, TOKENS_DARK };
export default { renderReport, RPT_JS, escText, escAttr, escapeJsonScript, TOKENS_LIGHT, TOKENS_DARK };
