import { describe, it, expect } from 'vitest'
import {
  parseCsv,
  parseJsonTabular,
  inferTypes,
  computeKpis,
  computeFilters,
  serializePayload,
  buildReportData,
  round2,
} from './report-data.js'

// ---------- Helpers para leer fixtures ----------
import fs from 'fs'
const FIX = 'src/lib/__fixtures__/report'
function leer(rel) { return fs.readFileSync(FIX + '/' + rel, 'utf8') }

// ---------- round2 ----------
describe('round2', () => {
  it('redondea a 2 decimales', () => {
    expect(round2(1.236)).toBe(1.24)
    expect(round2(1.234)).toBe(1.23)
  })
  it('no produce -0', () => {
    expect(round2(-0.001)).toBe(0)
    expect(Object.is(round2(-0.001), -0)).toBe(false)
    expect(round2(0)).toBe(0)
  })

  it('carry a centavos con epsilon (half-up consistente)', () => {
    expect(round2(2.999)).toBe(3)
    expect(round2(1.995)).toBe(2)
  })
})

// ---------- parseCsv: casos complejos ----------
describe('parseCsv - RFC-4180', () => {
  it('comillas dobles escapadas "" -> comilla literal', () => {
    const t = 'a,b\n"he ""lio"", ok",5'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.rows[0].original).toEqual(['he "lio", ok', '5'])
  })

  it('salto de linea dentro de comillas se preserva en la celda', () => {
    const t = 'a,b\n"linea1\nlinea2",5'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.rows[0].original[0]).toBe('linea1\nlinea2')
    expect(r.rows[0].original[1]).toBe('5')
  })

  it('CRLF se maneja como terminador', () => {
    const t = 'a,b\r\n1,2\r\n3,4'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(2)
    expect(r.rows[0].original).toEqual(['1', '2'])
  })

  it('BOM UTF-8 se descarta', () => {
    const t = '\uFEFFa,b\n1,2'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.columns[0].name).toBe('a')
  })

  it('sin salto final se parsea la ultima fila', () => {
    const t = 'a,b\n1,2'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(1)
    expect(r.rows[0].original).toEqual(['1', '2'])
  })

  it('filas cortas se rellenan con vacio y warning irregular_rows', () => {
    const t = 'a,b,c\n1,2\n3,4,5'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.rows[0].original).toEqual(['1', '2', ''])
    expect(r.rows[1].original).toEqual(['3', '4', '5'])
    expect(r.warnings.some(w => w.code === 'irregular_rows')).toBe(true)
  })

  it('filas largas ignoran extras y warning irregular_rows', () => {
    const t = 'a,b\n1,2,extra\n3,4'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.rows[0].original).toEqual(['1', '2'])
    expect(r.warnings.some(w => w.code === 'irregular_rows')).toBe(true)
  })

  it('lineas en blanco intermedias se ignoran', () => {
    const t = 'a,b\n1,2\n\n3,4\n'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(2)
    expect(r.rows[1].original).toEqual(['3', '4'])
  })

  it('headers vacios -> columna_N', () => {
    const t = 'a,,c\n1,2,3'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.columns.map(c => c.name)).toEqual(['a', 'columna_2', 'c'])
  })

  it('headers duplicados -> nombre_2', () => {
    const t = 'a,a,a\n1,2,3'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.columns.map(c => c.name)).toEqual(['a', 'a_2', 'a_3'])
  })

  it('CSV vacio => error de datos', () => {
    const r = parseCsv('')
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/vacio/)
  })

  it('solo header => error de datos', () => {
    const r = parseCsv('a,b')
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/filas de datos/)
  })
})

// ---------- delimitador ----------
describe('parseCsv - deteccion de delimitador', () => {
  it('detecta ; cuando todas las filas consistentes con ;', () => {
    const t = 'a;b;c\n1;2;3'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.columns.length).toBe(3)
    expect(r.rows[0].original).toEqual(['1', '2', '3'])
  })

  it('detecta tab', () => {
    const t = 'a\tb\tc\n1\t2\t3'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.columns.length).toBe(3)
  })

  it('empate entre , y ; gana , (preferencia)', () => {
    // Ambas consistentes con 2 columnas; ',' gana por preferencia
    const t = 'a,b\n1,2'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.columns.length).toBe(2)
  })

  it('comas dentro de texto con comillas no rompen deteccion', () => {
    const t = 'a,b\n"x, y",2'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.rows[0].original).toEqual(['x, y', '2'])
  })

  it('comma decimal no se confunde con delimitador ;', () => {
    const t = 'a;b\n1,5;2'
    const r = parseCsv(t)
    expect(r.ok).toBe(true)
    expect(r.rows[0].original).toEqual(['1,5', '2'])
  })
})

// ---------- tipado ----------
describe('tipado por columna', () => {
  it('column vacia -> empty', () => {
    const p = parseCsv('a,b\n,\n,')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    expect(columnas[1].kind).toBe('empty')
    expect(rows[0].typed[1]).toBe('')
  })

  it('numeros punto, sin ceros a la izquierda => number', () => {
    const p = parseCsv('a\n1\n2.5\n10')
    const { columnas } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('number')
  })

  it('ceros a la izquierda 00123 => text', () => {
    const p = parseCsv('a\n00123\n00456')
    const { columnas } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('text')
  })

  it('coma decimal unanime => number normalizado', () => {
    const p = parseCsv('a\n1,5\n2,50', { delimiter: ';' })
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('number')
    expect(rows[0].typed[0]).toBe(1.5)
    expect(rows[1].typed[0]).toBe(2.5)
  })

  it('mixto punto y coma decimal => text + mixed_column', () => {
    const p = parseCsv('a\n1.5\n2,5', { delimiter: ';' })
    const { columnas, warnings } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('text')
    expect(warnings.some(w => w.code === 'mixed_column')).toBe(true)
  })

  it('entero > MAX_SAFE_INTEGER => text + unsafe_number', () => {
    const p = parseCsv('a\n9007199254740993\n9007199254740994')
    const { columnas, warnings } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('text')
    expect(warnings.some(w => w.code === 'unsafe_number')).toBe(true)
  })

  it('fecha YYYY-MM-DD valida => date + sortKey YYYYMMDD', () => {
    const p = parseCsv('a\n2026-02-28\n2026-01-05')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('date')
    expect(rows[0].typed[0]).toBe('20260228')
    expect(rows[1].typed[0]).toBe('20260105')
  })

  it('fecha DD/MM/YYYY (dia primero) => date', () => {
    const p = parseCsv('a\n28/02/2026\n05/01/2026')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('date')
    expect(rows[0].typed[0]).toBe('20260228')
  })

  it('fecha DD-MM-YYYY => date', () => {
    const p = parseCsv('a\n28-02-2026')
    const { columnas } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('date')
  })

  it('fecha ISO con hora => date + sortKey YYYYMMDDHHMMSS', () => {
    const p = parseCsv('a\n2026-02-28T14:30:00')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('date')
    expect(rows[0].typed[0]).toBe('20260228143000')
  })

  it('fecha invalida (2026-02-30) => text + mixed_column', () => {
    const p = parseCsv('a\n2026-02-30\n2026-01-05')
    const { columnas, warnings } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('text')
    expect(warnings.some(w => w.code === 'mixed_column')).toBe(true)
  })

  it('bisiesto 2024-02-29 valido', () => {
    const p = parseCsv('a\n2024-02-29')
    const { columnas } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('date')
  })

  it('vacios en columna tipada van al final (typed vacio)', () => {
    const p = parseCsv('a,b\n5,\n,3')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('number')
    expect(rows[1].typed[0]).toBe('')
  })

  it('mixed number/date => text + mixed_column', () => {
    const p = parseCsv('a\n5\n2026-01-01')
    const { columnas, warnings } = inferTypes(p.columns, p.rows)
    expect(columnas[0].kind).toBe('text')
    expect(warnings.some(w => w.code === 'mixed_column')).toBe(true)
  })
})

// ---------- JSON tabular ----------
describe('parseJsonTabular', () => {
  it('array de objetos => filas', () => {
    const r = parseJsonTabular([{ a: '1', b: '2' }, { a: '3', b: '4' }])
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(2)
    expect(r.rows[0].original).toEqual(['1', '2'])
  })

  it('{rows, columns} => usa columnas declaradas', () => {
    const r = parseJsonTabular({ columns: ['b', 'a'], rows: [{ a: '1', b: '2' }] })
    expect(r.ok).toBe(true)
    expect(r.columns.map(c => c.name)).toEqual(['b', 'a'])
    expect(r.rows[0].original).toEqual(['2', '1'])
  })

  it('null se convierte en vacio', () => {
    const r = parseJsonTabular([{ a: null, b: 'x' }])
    expect(r.ok).toBe(true)
    expect(r.rows[0].original).toEqual(['', 'x'])
  })

  it('objeto anidado => error', () => {
    const r = parseJsonTabular([{ a: { x: 1 } }])
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/anidado/)
  })

  it('JSON string invalido => error', () => {
    const r = parseJsonTabular('no es json {')
    expect(r.ok).toBe(false)
  })

  it('JSON sin filas => error', () => {
    const r = parseJsonTabular([])
    expect(r.ok).toBe(false)
  })

  it('fila sin key declarada => celda vacia (no error de anidado)', () => {
    const r = parseJsonTabular({ rows: [{ a: '1', b: '2' }, { a: '3' }], columns: ['a', 'b'] })
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(2)
    expect(r.rows[0].original).toEqual(['1', '2'])
    expect(r.rows[1].original).toEqual(['3', ''])
  })

  it('objeto anidado definido sigue dando error', () => {
    const r = parseJsonTabular([{ a: { b: 1 } }])
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/anidado/)
  })
})

// ---------- KPIs ----------
describe('computeKpis', () => {
  const base = (columnas, rows, opts) => computeKpis(columnas, rows, opts || {})

  it('base: filas y columnas siempre', () => {
    const p = parseCsv('a,b\n1,2\n3,4')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const k = base(columnas, rows)
    expect(k.ok).toBe(true)
    expect(k.base).toEqual([
      { label: 'Filas', value: 2 },
      { label: 'Columnas', value: 2 },
    ])
  })

  it('default primeras 4 numericas', () => {
    const p = parseCsv('a,b,c,d,e\n1,2,3,4,5\n6,7,8,9,10')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const k = base(columnas, rows)
    expect(k.perColumn.map(pc => pc.columna)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('sum/avg/min/max redondeo 2', () => {
    const p = parseCsv('a\n1\n3\n5')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const k = base(columnas, rows)
    expect(k.perColumn[0].sum).toBe(9)
    expect(k.perColumn[0].avg).toBe(3)
    expect(k.perColumn[0].min).toBe(1)
    expect(k.perColumn[0].max).toBe(5)
  })

  it('avg redondea a 2 decimales sin -0', () => {
    const p = parseCsv('a\n1\n2')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const k = base(columnas, rows)
    expect(k.perColumn[0].avg).toBe(1.5)
    expect(Object.is(k.perColumn[0].avg, -0)).toBe(false)
  })

  it('vacios excluidos de KPIs', () => {
    const p = parseCsv('a\n5\n\n3')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const k = base(columnas, rows)
    expect(k.perColumn[0].n).toBe(2)
    expect(k.perColumn[0].sum).toBe(8)
  })

  it('--kpi selecciona columnas pedidas (reemplaza default)', () => {
    const p = parseCsv('a,b\n1,2\n3,4')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const k = base(columnas, rows, { kpiCols: ['b'] })
    expect(k.perColumn.map(pc => pc.columna)).toEqual(['b'])
  })

  it('kpi columna inexistente => error', () => {
    const p = parseCsv('a\n1')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const k = base(columnas, rows, { kpiCols: ['z'] })
    expect(k.ok).toBe(false)
    expect(k.error).toMatch(/inexistente/)
  })

  it('kpi columna no numerica => error', () => {
    const p = parseCsv('a\nx\ny')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const k = base(columnas, rows, { kpiCols: ['a'] })
    expect(k.ok).toBe(false)
    expect(k.error).toMatch(/no numerica/)
  })
})

// ---------- filtros ----------
describe('computeFilters', () => {
  it('texto con 2..50 distintos y distintos < noVacios => filtro', () => {
    const p = parseCsv('a,b\nx,1\nx,2\ny,1\nx,3')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const f = computeFilters(columnas, rows, p.rows)
    const colA = f.filtros.find(f => f.columna === 'a')
    expect(colA.valores).toEqual(['x', 'y'])
  })

  it('solo 1 distinto => no filtro', () => {
    const p = parseCsv('a\nx\nx\nx')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const f = computeFilters(columnas, rows, p.rows)
    expect(f.filtros.length).toBe(0)
  })

  it('mas de 50 distintos => no filtro', () => {
    const filas = Array.from({ length: 51 }, (_, i) => 'v' + i + ',1').join('\n')
    const p = parseCsv('a,b\n' + filas)
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const f = computeFilters(columnas, rows, p.rows)
    expect(f.filtros.length).toBe(0)
  })

  it('distintos == noVacios (sin repetir) => no filtro', () => {
    const p = parseCsv('a\nx\ny\nz')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const f = computeFilters(columnas, rows, p.rows)
    expect(f.filtros.length).toBe(0)
  })

  it('valores vacios fuera del filtro', () => {
    const p = parseCsv('a\nx\ny\nx\n')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const f = computeFilters(columnas, rows, p.rows)
    const colA = f.filtros.find(f => f.columna === 'a')
    expect(colA.valores).toEqual(['x', 'y'])
  })

  it('orden codepoint asc', () => {
    const p = parseCsv('a\nb\na\nc\na\n')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const f = computeFilters(columnas, rows, p.rows)
    expect(f.filtros[0].valores).toEqual(['a', 'b', 'c'])
  })

  it('solo columnas text (no number)', () => {
    const p = parseCsv('a,b\nx,1\nx,2\ny,1')
    const { columnas, rows } = inferTypes(p.columns, p.rows)
    const f = computeFilters(columnas, rows, p.rows)
    expect(f.filtros.length).toBe(1)
    expect(f.filtros[0].columna).toBe('a')
  })
})

// ---------- warnings ----------
describe('warnings - catalogo cerrado', () => {
  it('irregular_rows', () => {
    const p = parseCsv('a,b\n1\n2,3')
    expect(p.warnings.some(w => w.code === 'irregular_rows')).toBe(true)
  })

  it('mixed_column', () => {
    const p = parseCsv('a\n1\nx')
    const { columnas, warnings } = inferTypes(p.columns, p.rows)
    expect(warnings.some(w => w.code === 'mixed_column')).toBe(true)
  })

  it('unsafe_number', () => {
    const p = parseCsv('a\n9007199254740993')
    const { columnas, warnings } = inferTypes(p.columns, p.rows)
    expect(warnings.some(w => w.code === 'unsafe_number')).toBe(true)
  })
})

// ---------- payload canonico ----------
describe('serializePayload', () => {
  it('escape total < > & U+2028 U+2029', () => {
    const s = serializePayload({ a: '</script><script>alert(1)</script>', b: 'x&y', c: 'u\u2028v\u2029w' })
    expect(s).not.toContain('</script>')
    expect(s).toContain('\\u003c')
    expect(s).toContain('\\u003e')
    expect(s).toContain('\\u0026')
    expect(s).toContain('\\u2028')
    expect(s).toContain('\\u2029')
  })

  it('claves orden fijo (alfabetico) determinista', () => {
    const obj = { z: 1, a: 2, m: 3 }
    const s1 = serializePayload(obj)
    const s2 = serializePayload(obj)
    expect(s1).toBe(s2)
    // 'a' antes de 'm' antes de 'z'
    const iA = s1.indexOf('"a"')
    const iM = s1.indexOf('"m"')
    const iZ = s1.indexOf('"z"')
    expect(iA < iM && iM < iZ).toBe(true)
  })

  it('determinista entre dos llamadas con mismo objeto', () => {
    const obj = { rows: [[1, 2]], cols: ['a'] }
    expect(serializePayload(obj)).toBe(serializePayload(obj))
  })
})

// ---------- buildReportData (fixtures reales) ----------
describe('buildReportData - fixtures', () => {
  it('ventas-mini.csv: ~54 filas, tipos correctos, KPIs monto/unidades', () => {
    const t = leer('ventas-mini.csv')
    const r = buildReportData(t)
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(54)
    const kMonto = r.kpis.perColumn.find(k => k.columna === 'monto')
    expect(kMonto).toBeDefined()
    expect(kMonto.n).toBe(54)
  })

  it('ventas-coma.csv: ; y coma decimal, BOM descartado', () => {
    const t = leer('ventas-coma.csv')
    const r = buildReportData(t, { encoding: 'utf8' })
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(4)
    const k = r.kpis.perColumn.find(k => k.columna === 'monto')
    expect(k).toBeDefined()
  })

  it('precios-audit.json: array de objetos, sku ceros a la izquierda => text', () => {
    const t = leer('precios-audit.json')
    const r = buildReportData(t)
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(15)
    // sku como texto (ceros a la izquierda) -> kind text
    const skuIdx = r.columns.findIndex(c => c.name === 'sku')
    expect(r.tipos[skuIdx]).toBe('text')
  })

  it('xss.csv: payloads no rompen parseo', () => {
    const t = leer('xss.csv')
    const r = buildReportData(t)
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(3)
  })

  it('limite de filas detectado', () => {
    const filas = Array.from({ length: 50001 }, () => 'a,b').join('\n')
    const r = buildReportData('col1,col2\n' + filas)
    expect(r.ok).toBe(false)
    expect(r.limiteFilas).toBe(true)
    expect(r.error).toMatch(/filas/)
  })
})

// ---------- integracion determinista ----------
describe('buildReportData - determinismo y payload', () => {
  it('mismo input da mismo payload (determinista)', () => {
    const t = 'a,b\n1,2\n3,4'
    const r1 = buildReportData(t)
    const r2 = buildReportData(t)
    expect(r1.payload).toBe(r2.payload)
    expect(r1.bytes).toBe(r2.bytes)
  })

  it('payload tiene claves en orden fijo (alfabetico)', () => {
    const r = buildReportData('a,b\n1,2')
    const payload = JSON.parse(r.payload)
    const keys = Object.keys(payload)
    const ordenados = [...keys].sort()
    expect(keys).toEqual(ordenados)
  })
})

describe('buildReportData - kpi invalido', () => {
  it('kpi inexistente: kpis.ok false, error definido, sin warning irregular_rows', () => {
    const r = buildReportData('a,b\n1,2', { kpiCols: ['noexiste'] })
    expect(r.kpis.ok).toBe(false)
    expect(r.kpis.error).toMatch(/inexistente/)
    expect(r.kpis.error).toMatch(/noexiste/)
    expect(r.warnings.some((w) => w.code === 'irregular_rows')).toBe(false)
  })

  it('kpi no numerica: kpis.ok false con nombre de columna', () => {
    const r = buildReportData('a,b\n1,x\n2,y', { kpiCols: ['b'] })
    expect(r.kpis.ok).toBe(false)
    expect(r.kpis.error).toMatch(/no numerica/)
    expect(r.kpis.error).toMatch(/b/)
    expect(r.warnings.some((w) => w.code === 'irregular_rows')).toBe(false)
  })
})

describe('buildReportData - borde (A2/C4/A4)', () => {
  it('A2: JSON con BOM UTF-8 se descarta y parsea', () => {
    const r = buildReportData('\uFEFF[{"a":1,"b":2}]')
    expect(r.ok).toBe(true)
    expect(r.numDataRows).toBe(1)
    expect(r.columns.map(c => c.name)).toEqual(['a', 'b'])
  })

  it('C4: delimitador empate => gana coma (preferencia ",")', () => {
    const r = buildReportData('a,b;c\nd,e;f')
    expect(r.ok).toBe(true)
    // gana ',' (preferencia de empate): 'b;c' es una sola celda, no dos
    expect(r.columns.map(c => c.name)).toEqual(['a', 'b;c'])
    expect(r.numDataRows).toBe(1)
  })

  it('A4: kpi avg sobre suma raw (0.013 y 0.016 => sum 0.03, avg 0.01)', () => {
    const r = buildReportData('v\n0.013\n0.016', { kpiCols: ['v'] })
    expect(r.ok).toBe(true)
    const k = r.kpis.perColumn.find((x) => x.columna === 'v')
    expect(k).toBeDefined()
    expect(k.sum).toBe(0.03)
    expect(k.avg).toBe(0.01)
  })
})
