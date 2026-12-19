import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs-extra'
import os from 'node:os'
import path from 'path'
import { report } from './report.js'

let tmpDir
beforeEach(async () => { tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-report-')) })
afterEach(async () => { await fs.remove(tmpDir) })

function write(rel, content) {
  const p = path.join(tmpDir, rel)
  fs.ensureDirSync(path.dirname(p))
  fs.writeFileSync(p, content)
  return p
}

function csv(rows, sep = ',') {
  return rows.map((r) => r.join(sep)).join('\n') + '\n'
}

const ventasMini = path.join('src', 'lib', '__fixtures__', 'report', 'ventas-mini.csv')
const ventasComa = path.join('src', 'lib', '__fixtures__', 'report', 'ventas-coma.csv')
const preciosAudit = path.join('src', 'lib', '__fixtures__', 'report', 'precios-audit.json')
const xssCsv = path.join('src', 'lib', '__fixtures__', 'report', 'xss.csv')

describe('commands/report.js', () => {
  it('default out + linea normal stdout', async () => {
    const inp = write('v.csv', csv([['fecha','monto'], ['2026-01-05','1200.00'], ['2026-01-06','15.50']]))
    const res = await report(inp, {}, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    expect(res.out).toBe('reporte: ' + path.join(tmpDir, 'v.report.html') + ' (2 filas, 2 columnas)')
    expect(fs.readFileSync(path.join(tmpDir, 'v.report.html'), 'utf8')).toContain('<!DOCTYPE html>')
  })

  it('--out explicito escribe ahi', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const outp = path.join(tmpDir, 'mireporte.html')
    const res = await report(inp, { out: outp }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    expect(res.out).toContain('reporte: ' + outp)
    expect(fs.existsSync(outp)).toBe(true)
  })

  it('--out - => stdout empieza con <!DOCTYPE html>, exit 0, sin escribir archivo', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { out: '-' }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: (p, c) => { throw new Error('no debe escribirse') },
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    expect(res.out.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(fs.existsSync(path.join(tmpDir, 'v.report.html'))).toBe(false)
  })

  it('--json puro => JSON.parse ok, sin HTML en stdout', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { json: true, out: path.join(tmpDir, 'j.html') }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    const obj = JSON.parse(res.out)
    expect(obj.ok).toBe(true)
    expect(obj.title).toBe('v')
    expect(obj.rows).toBe(1)
    expect(obj.columns).toBe(2)
    expect(obj.pageSize).toBe(25)
    expect(obj.out).toBe(path.join(tmpDir, 'j.html'))
    expect(obj.sort).toBe(null)
    expect(Array.isArray(obj.kpis)).toBe(true)
    expect(Array.isArray(obj.filters)).toBe(true)
    expect(Array.isArray(obj.warnings)).toBe(true)
    expect(typeof obj.bytes).toBe('number')
    expect(res.out).not.toContain('<html')
    // archivo se escribio
    expect(fs.existsSync(path.join(tmpDir, 'j.html'))).toBe(true)
  })

  it('--dry-run no crea archivo', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const outp = path.join(tmpDir, 'd.html')
    const res = await report(inp, { dryRun: true, out: outp }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: (p, c) => { throw new Error('no debe escribirse') },
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    expect(fs.existsSync(outp)).toBe(false)
    expect(res.out).toContain('Reporte:')
    expect(res.out).toContain('Filas: 1')
    expect(res.out).toContain('Columnas: 2')
  })

  it('--dry-run --json devuelve JSON valido', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { dryRun: true, json: true }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: (p, c) => { throw new Error('no debe escribirse') },
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    const obj = JSON.parse(res.out)
    expect(obj.ok).toBe(true)
    expect(obj.rows).toBe(1)
  })

  it('--strict con warning (irregular_rows) => exit 1, sin archivo, stdout vacio, stderr avisos', async () => {
    const inp = write('irr.csv', csv([['a','b'], ['1','2'], ['3']]))
    const errs = []
    const res = await report(inp, { strict: true, out: path.join(tmpDir, 'x.html') }, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: (p, c) => { throw new Error('no debe escribirse') },
      log: () => {},
      error: (m) => errs.push(String(m)),
    })
    expect(res.code).toBe(1)
    expect(fs.existsSync(path.join(tmpDir, 'x.html'))).toBe(false)
    expect(res.out).toBe('')
    const avisos = errs.filter((m) => String(m).startsWith('aviso:'))
    expect(avisos.length).toBeGreaterThan(0)
  })

  it('--strict limpio => exit 0, escribe archivo', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const outp = path.join(tmpDir, 's.html')
    const errs = []
    const res = await report(inp, { strict: true, out: outp }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: (m) => errs.push(String(m)),
    })
    expect(res.code).toBe(0)
    expect(fs.existsSync(outp)).toBe(true)
    expect(res.out).toContain('reporte:')
  })

  it('--kpi valido => kpis en JSON', async () => {
    const inp = write('p.json', fs.readFileSync(path.join(process.cwd(), preciosAudit), 'utf8'))
    const res = await report(inp, { kpi: ['precio_lista'], json: true, out: path.join(tmpDir, 'k.html') }, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    const obj = JSON.parse(res.out)
    expect(obj.kpis.some((k) => k.columna === 'precio_lista')).toBe(true)
  })

  it('--kpi no numerico => exit 1', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','x']]))
    const res = await report(inp, { kpi: ['b'], out: path.join(tmpDir, 'k.html') }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(1)
  })

  it('--kpi inexistente => exit 1', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { kpi: ['noexiste'], out: path.join(tmpDir, 'k.html') }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(1)
  })

  it('--sort valido => sort en JSON', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2'], ['3','1']]))
    const res = await report(inp, { sort: 'a:asc', json: true, out: path.join(tmpDir, 's.html') }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    const obj = JSON.parse(res.out)
    expect(obj.sort).toEqual({ column: 'a', dir: 'asc' })
  })

  it('--sort inexistente => exit 1', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { sort: 'noexiste:asc', out: path.join(tmpDir, 's.html') }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(1)
  })

  it('--sort dir invalida => exit 2', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { sort: 'a:invalid', out: path.join(tmpDir, 's.html') }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(2)
  })

  it('--page-size invalido => exit 2', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    for (const ps of ['0', '4', '201', 'abc', '25.5']) {
      const res = await report(inp, { pageSize: ps, out: path.join(tmpDir, 's.html') }, {
        readFile: (p) => fs.readFileSync(p),
        writeFile: () => {},
        log: () => {},
        error: () => {},
      })
      expect(res.code).toBe(2)
    }
  })

  it('--delimiter invalido => exit 2', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']], '|'))
    const res = await report(inp, { delimiter: '|', out: path.join(tmpDir, 's.html') }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(2)
  })

  it('--encoding invalido => exit 2', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { encoding: 'ascii', out: path.join(tmpDir, 's.html') }, {
      readFile: (p) => fs.readFileSync(p),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(2)
  })

  it('mutex --out - + --json => exit 2', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { out: '-', json: true }, {
      readFile: () => Buffer.from(''),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(2)
  })

  it('mutex --out - + --dry-run => exit 2', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { out: '-', dryRun: true }, {
      readFile: () => Buffer.from(''),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(2)
  })

  it('input inexistente => exit 2', async () => {
    const res = await report(path.join(tmpDir, 'noexiste.csv'), {}, {
      readFile: () => { throw new Error('ENOENT') },
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(2)
  })

  it('CSV solo header => exit 1 (sin filas)', async () => {
    const inp = write('v.csv', 'a,b\n')
    const res = await report(inp, {}, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(1)
  })

  it('JSON anidado => exit 1', async () => {
    const inp = write('v.json', JSON.stringify([{ a: { b: 1 } }]))
    const res = await report(inp, {}, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(1)
  })

  it('ventas-mini.csv sin --delimiter => deteccion automatica exit 0', async () => {
    const inp = write('ventas-mini.csv', fs.readFileSync(path.join(process.cwd(), ventasMini), 'utf8'))
    const res = await report(inp, {}, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    expect(res.out).toContain('reporte:')
  })

  it('ventas-coma.csv con --delimiter ; y --encoding latin1 => exit 0', async () => {
    const inp = write('ventas-coma.csv', fs.readFileSync(path.join(process.cwd(), ventasComa), 'utf8'))
    const res = await report(inp, { delimiter: ';', encoding: 'latin1', out: path.join(tmpDir, 'vc.html') }, {
      readFile: (p) => fs.readFileSync(p, 'latin1'),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
  })

  it('warnings solo stderr (no stdout)', async () => {
    const inp = write('irr.csv', csv([['a','b','c'], ['1','2'], ['3','4','5','6']]))
    const errs = []
    const res = await report(inp, { out: path.join(tmpDir, 'i.html') }, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: (m) => errs.push(String(m)),
    })
    expect(res.code).toBe(0)
    expect(res.out).not.toMatch(/aviso:/)
    const avisos = errs.filter((m) => String(m).startsWith('aviso:'))
    expect(avisos.length).toBeGreaterThan(0)
  })

  it('determinismo: dos corridas mismo html byte a byte', async () => {
    const inp = write('det.csv', csv([['a','b'], ['1','2'], ['3','4']]))
    const o1 = path.join(tmpDir, 'a.html')
    const o2 = path.join(tmpDir, 'b.html')
    const baseIO = {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      log: () => {},
      error: () => {},
    }
    const r1 = await report(inp, { out: o1 }, { ...baseIO, writeFile: (p, c) => fs.writeFileSync(p, c) })
    const r2 = await report(inp, { out: o2 }, { ...baseIO, writeFile: (p, c) => fs.writeFileSync(p, c) })
    expect(r1.code).toBe(0)
    expect(r2.code).toBe(0)
    const h1 = fs.readFileSync(o1)
    const h2 = fs.readFileSync(o2)
    expect(h1.equals(h2)).toBe(true)
    expect(h1.toString()).not.toMatch(/Date|Math\.random|Intl|toLocaleString/)
  })

  it('sin archivos temporales sobrantes en dir de salida', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const outp = path.join(tmpDir, 'final.html')
    const res = await report(inp, { out: outp }, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    const entries = fs.readdirSync(tmpDir)
    expect(entries).toContain('final.html')
    expect(entries.some((e) => e.endsWith('.tmp') || e.endsWith('.temp'))).toBe(false)
  })

  it('limite filas > 50000 => exit 2 con numero real', async () => {
    const filas = [['c1','c2']]
    for (let i = 0; i < 50001; i++) filas.push(['v' + i, String(i)])
    const inp = write('big.csv', filas.map((r) => r.join(',')).join('\n'))
    const res = await report(inp, {}, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(2)
    expect(String(res.json && res.json.error)).toContain('50001')
  })

  it('limite payload > 8MB => exit 2 con numero real', async () => {
    const ancho = 120
    const celdas = Array(ancho).fill('x'.repeat(40000))
    const filas = [Array(ancho).fill('c').map((_, i) => 'col' + i), celdas, celdas]
    const inp = write('payload.csv', filas.map((r) => r.join(',')).join('\n'))
    const res = await report(inp, {}, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: () => {},
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(2)
    const msg = String(res.json && res.json.error)
    expect(msg).toMatch(/8 MB|8388608/)
  })

  it('error de escritura => exit 2', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const res = await report(inp, { out: path.join(tmpDir, 'no-dir', 'x.html') }, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: () => { throw new Error('EACCES') },
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(2)
  })

  it('--strict --out - con warning => exit 1, stdout vacio', async () => {
    const inp = write('irr.csv', csv([['a','b'], ['1','2'], ['3']]))
    const errs = []
    const res = await report(inp, { out: '-', strict: true }, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: () => { throw new Error('no debe escribirse') },
      log: () => {},
      error: (m) => errs.push(String(m)),
    })
    expect(res.code).toBe(1)
    expect(res.out).toBe('')
    expect(errs.some((m) => String(m).startsWith('aviso:'))).toBe(true)
  })

  /** Helper: ejecuta report capturando stderr en errs. */
  function errIo() {
    const errs = []
    return {
      errs,
      io: {
        readFile: (p) => fs.readFileSync(p, 'utf8'),
        writeFile: (p, c) => fs.writeFileSync(p, c),
        log: () => {},
        error: (m) => errs.push(String(m)),
      },
    }
  }

  it.each([
    ['page-size invalido', { pageSize: '999' }, 2],
    ['delimiter invalido', { delimiter: '|' }, 2],
    ['encoding invalido', { encoding: 'ascii' }, 2],
    ['mutex out- + json', { out: '-', json: true }, 2],
    ['mutex out- + dry-run', { out: '-', dryRun: true }, 2],
  ])('error de uso %s => stdout vacio y stderr error:', async (nombre, opts, code) => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const { errs, io } = errIo()
    const res = await report(inp, { ...opts, out: opts.out || path.join(tmpDir, 'x.html') }, io)
    expect(res.code).toBe(code)
    expect(res.out).toBe('')
    expect(errs.some((m) => String(m).startsWith('error:'))).toBe(true)
  })

  it.each([
    ['kpi inexistente', { kpi: ['noexiste'] }, 1],
    ['kpi no numerica', { kpi: ['b'] }, 1],
    ['kpi mixto (valido + invalido)', { kpi: ['a', 'noexiste'] }, 1],
    ['sort inexistente', { sort: 'noexiste:asc' }, 1],
    ['CSV solo header', {}, 1],
    ['JSON anidado', {}, 1],
    ['strict con warning', { strict: true }, 1],
  ])('error de datos %s => stdout vacio y stderr error:', async (nombre, opts, code) => {
    let inp, contenido
    if (nombre === 'CSV solo header') {
      inp = write('v.csv', 'a,b\n')
      contenido = fs.readFileSync(inp, 'utf8')
    } else if (nombre === 'JSON anidado') {
      inp = write('v.json', JSON.stringify([{ a: { b: 1 } }]))
      contenido = fs.readFileSync(inp, 'utf8')
    } else if (nombre === 'strict con warning') {
      inp = write('irr.csv', csv([['a','b'], ['1','2'], ['3']]))
      contenido = fs.readFileSync(inp, 'utf8')
    } else {
      inp = write('v.csv', csv([['a','b'], ['1','x'], ['2','y']]))
      contenido = fs.readFileSync(inp, 'utf8')
    }
    const { errs, io } = errIo()
    const out = opts.out ? opts.out : path.join(tmpDir, 'x.html')
    const res = await report(inp, { ...opts, out }, io)
    expect(res.code).toBe(code)
    expect(res.out).toBe('')
    expect(errs.some((m) => String(m).startsWith('error:'))).toBe(true)
    if (nombre === 'kpi inexistente') {
      expect(errs.some((m) => /inexistente/.test(m) && /noexiste/.test(m))).toBe(true)
    }
    if (nombre === 'kpi no numerica') {
      expect(errs.some((m) => /no numerica/.test(m))).toBe(true)
    }
  })

  it('--kpi vendedor (texto) => error no numerica con nombre de columna', async () => {
    const inp = write('ventas-mini.csv', fs.readFileSync(path.join(process.cwd(), ventasMini), 'utf8'))
    const { errs, io } = errIo()
    const res = await report(inp, { kpi: ['vendedor'], out: path.join(tmpDir, 'k.html') }, io)
    expect(res.code).toBe(1)
    expect(res.out).toBe('')
    expect(errs.some((m) => /no numerica/.test(m) && /vendedor/.test(m))).toBe(true)
  })

  it('lectura fallida => stdout vacio y stderr error:', async () => {
    const { errs, io } = errIo()
    io.readFile = () => { throw new Error('ENOENT') }
    const res = await report(path.join(tmpDir, 'no.csv'), {}, io)
    expect(res.code).toBe(2)
    expect(res.out).toBe('')
    expect(errs.some((m) => String(m).startsWith('error:'))).toBe(true)
  })

  it('json + exito => stdout es un solo JSON parseable, sin HTML', async () => {
    const inp = write('v.csv', csv([['a','b'], ['1','2']]))
    const { errs, io } = errIo()
    const res = await report(inp, { json: true, out: path.join(tmpDir, 'j.html') }, io)
    expect(res.code).toBe(0)
    const obj = JSON.parse(res.out)
    expect(obj.ok).toBe(true)
    expect(res.out).not.toContain('<html')
    expect(errs.length).toBe(0)
  })

  it('KPI suma redondeada a 2 decimales (0.1+0.2=0.3, sin -0)', async () => {
    const inp = write('dec.csv', csv([['c'], ['0.1'], ['0.2']]))
    const res = await report(inp, { kpi: ['c'], json: true, out: path.join(tmpDir, 'd.html') }, {
      readFile: (p) => fs.readFileSync(p, 'utf8'),
      writeFile: (p, c) => fs.writeFileSync(p, c),
      log: () => {},
      error: () => {},
    })
    expect(res.code).toBe(0)
    const obj = JSON.parse(res.out)
    const k = obj.kpis.find((x) => x.columna === 'c')
    expect(k.sum).toBe(0.3)
    expect(k.avg).toBe(0.15)
  })
})
