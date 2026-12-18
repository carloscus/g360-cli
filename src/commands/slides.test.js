import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import fs from 'fs-extra'
import os from 'node:os'
import path from 'path'
import { slides } from './slides.js'

let tmpDir
beforeEach(async () => { tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-slides-')) })
afterEach(async () => { await fs.remove(tmpDir) })

function write(rel, content) {
  const p = path.join(tmpDir, rel)
  fs.ensureDirSync(path.dirname(p))
  fs.writeFileSync(p, content, 'utf8')
  return p
}

describe('commands/slides.js', () => {
  it('render default out archivo y salida basica', async () => {
    const deck = write('deck.deck.md', `## Slide 1\nlayout: title\nTitle: Hola\n## Slide 2\nlayout: title-content\nTitle: Mundo\nBody:\n- item\n`)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.slides.html') })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('lang="es"')
    expect(html).toContain('charset="utf-8"')
    expect(html).toContain('<style')
    expect(html).toContain('<script')
    expect(html).toContain('Hola')
    expect(html).toContain('Mundo')
    expect(html).not.toMatch(/https?:\/\//)
    expect(html).not.toMatch(/eval\s*\(/)
  })

  it('--out - => stdout HTML puro (sin escribir archivo)', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: Stdout\n`)
    const res = await slides(deck, { out: '-' })
    expect(res.code).toBe(0)
    expect(res.out).toContain('<!DOCTYPE html>')
    expect(res.out).toContain('Stdout')
    expect(fs.existsSync(path.join(tmpDir, 'd.slides.html'))).toBe(false)
  })

  it('--json => solo JSON {out, slides, warnings}', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: J\n`)
    const res = await slides(deck, { json: true, out: path.join(tmpDir, 'j.html') })
    expect(res.code).toBe(0)
    const obj = res.json || {}
    expect(obj.slides).toBe(1)
    expect(Array.isArray(obj.warnings)).toBe(true)
    expect(typeof obj.out).toBe('string')
  })

  it('--json con --out - => exit 2 (mutex)', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: J\n`)
    const res = await slides(deck, { out: '-', json: true })
    expect(res.code).toBe(2)
  })

  it('--dry-run con --out - => exit 2 (mutex)', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: D\n`)
    const res = await slides(deck, { out: '-', dryRun: true })
    expect(res.code).toBe(2)
  })

  it('--dry-run no escribe archivo', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: Dry\n`)
    const res = await slides(deck, { dryRun: true, out: path.join(tmpDir, 'x.html') })
    expect(res.code).toBe(0)
    expect(fs.existsSync(path.join(tmpDir, 'x.html'))).toBe(false)
  })

  it('archivo inexistente => exit 2', async () => {
    const res = await slides(path.join(tmpDir, 'noexiste.deck.md'), {})
    expect(res.code).toBe(2)
  })

  it('extension invalida => exit 2', async () => {
    const deck = write('d.txt', `## Slide 1\nTitle: T\n`)
    const res = await slides(deck, {})
    expect(res.code).toBe(2)
  })

  it('sin ## Slide N => exit 2 con hint', async () => {
    const deck = write('d.deck.md', `---\ntitle: Outlook\nstructure:\n  - ink: [1]\n---\n\n# Slide 1 - Cover\n- Title: Hola\n`)
    const res = await slides(deck, { out: path.join(tmpDir, 'o.html') })
    expect(res.code).toBe(2)
    expect(String(res.out)).toMatch(/## Slide N/)
  })

  it('--strict con warnings => exit 1', async () => {
    const deck = write('d.deck.md', `## Slide 1\nlayout: inexistente\nTitle: T\n`)
    const res = await slides(deck, { strict: true, out: path.join(tmpDir, 's.html') })
    expect(res.code).toBe(1)
  })

  it('--theme no permitido => warning y usa g360', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: T\n`)
    const res = await slides(deck, { theme: 'no-existe', out: path.join(tmpDir, 't.html') })
    expect(res.code).toBe(0)
    expect((res.json && res.json.warnings).some(w => /no permitido/.test(w))).toBe(true)
  })

  it('determinismo: dos renders iguales, sin Date/random', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: T\n## Slide 2\nTitle: U\n`)
    const o1 = path.join(tmpDir, 'a.html')
    const o2 = path.join(tmpDir, 'b.html')
    const r1 = await slides(deck, { out: o1 })
    const r2 = await slides(deck, { out: o2 })
    expect(r1.code).toBe(0)
    expect(r2.code).toBe(0)
    const h1 = fs.readFileSync(o1, 'utf8')
    const h2 = fs.readFileSync(o2, 'utf8')
    expect(h1).toBe(h2)
    expect(h1).not.toMatch(/Date/)
    expect(h1).not.toMatch(/Math\.random/)
  })

  /** Minimo PNG valido (8 bytes firma + IHDR + IEND). */
  function minPng() {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const ihdrData = Buffer.alloc(13)
    ihdrData.writeUInt32BE(1, 0)   // width 1
    ihdrData.writeUInt32BE(1, 4)   // height 1
    ihdrData[8] = 8; ihdrData[9] = 2; ihdrData[10] = 0; ihdrData[11] = 0; ihdrData[12] = 0
    function chunk(type, data) {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0)
      const crc = Buffer.alloc(4)
      return Buffer.concat([len, Buffer.from(type), data, crc])
    }
    return Buffer.concat([signature, chunk('IHDR', ihdrData), chunk('IEND', Buffer.alloc(0))])
  }

  /** PNG válido de ~sizeMB: signature + IHDR + IDAT grande + IEND. mimeFromBytes lee solo los 4 primeros bytes. */
  function pngBig(sizeMB) {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const ihdrData = Buffer.alloc(13)
    ihdrData.writeUInt32BE(1, 0)
    ihdrData.writeUInt32BE(1, 4)
    ihdrData[8] = 8; ihdrData[9] = 2; ihdrData[10] = 0; ihdrData[11] = 0; ihdrData[12] = 0
    const idat = Buffer.alloc(Math.floor(sizeMB * 1024 * 1024), 0)
    function chunk(type, data) {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0)
      const crc = Buffer.alloc(4)
      return Buffer.concat([len, Buffer.from(type), data, crc])
    }
    return Buffer.concat([signature, chunk('IHDR', ihdrData), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))])
  }

  function writeImage(rel, buf) { return write(rel, buf) } // write usa writeFileSync (acepta Buffer)

  it('imagen PNG se embebe como base64 y sin rutas absolutas', async () => {
    const png = minPng()
    const deck = write('img.deck.md', `## Slide 1\nTitle: Img\nImage: assets/logo.png|Logo\n`)
    writeImage('assets/logo.png', png)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).toContain('data:image/png;base64,')
    expect(html).not.toMatch(/[A-Z]:\\/) // sin rutas absolutas
    expect(html).toContain('Logo')
  })

  it('SVG no se embebe v1 (warning + alt, sin data:image/svg)', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const deck = write('svg.deck.md', `## Slide 1\nTitle: Svg\nImage: diagrama.svg|Diagrama\n`)
    writeImage('diagrama.svg', svg)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toContain('data:image/svg')
    expect((res.json && res.json.warnings).some(w => /svg/i.test(w))).toBe(true)
  })

  it('traversoria ../ es rechazada (warning, sin embebe)', async () => {
    const png = minPng()
    const deck = write('trav.deck.md', `## Slide 1\nTitle: Trav\nImage: ../fuera.png|Fuera\n`)
    writeImage('fuera.png', png)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toContain('data:image')
    expect((res.json && res.json.warnings).some(w => /conten|fuera|\.\./i.test(w))).toBe(true)
  })

  it('archivo con extension .png pero contenido texto => MIME invalido (warning)', async () => {
    const deck = write('mime.deck.md', `## Slide 1\nTitle: Mime\nImage: falso.png|Falso\n`)
    writeImage('falso.png', Buffer.from('esto no es una imagen'))
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toContain('data:image')
    expect((res.json && res.json.warnings).some(w => /MIME/.test(w))).toBe(true)
  })

  it('--no-inline-images deja src relativa (sin base64)', async () => {
    const png = minPng()
    const deck = write('ni.deck.md', `## Slide 1\nTitle: Ni\nImage: assets/a.png|A\n`)
    writeImage('assets/a.png', png)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html'), noInlineImages: true })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toContain('data:image')
    expect(html).toContain('assets/a.png')
  })

  it('E4 contraste AA del tema por defecto', async () => {
    const { validateThemeContrast, buildThemeVars } = await import('../lib/deck-brand.js')
    const vars = buildThemeVars('g360', {})
    const r = validateThemeContrast(vars)
    expect(r.ok).toBe(true)
  })

  it('--json sin --out no crashea y devuelve JSON {out, slides, warnings} con out = default', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: J\n`)
    const res = await slides(deck, { json: true })
    expect(res.code).toBe(0)
    const obj = JSON.parse(res.out)
    expect(obj.slides).toBe(1)
    expect(Array.isArray(obj.warnings)).toBe(true)
    expect(obj.out).toBe(path.join(tmpDir, 'd.slides.html'))
    expect(fs.existsSync(obj.out)).toBe(true) // default out se escribe aunque sin --out
  })

  it('--out custom --json informa el path custom en out', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: C\n`)
    const custom = path.join(tmpDir, 'custom.slides.html')
    const res = await slides(deck, { out: custom, json: true })
    expect(res.code).toBe(0)
    const obj = JSON.parse(res.out)
    expect(obj.out).toBe(custom)
    expect(fs.existsSync(custom)).toBe(true)
  })

  it('--out - con warnings acumula warnings (se envían a stderr en la CLI) y code 0', async () => {
    const deck = write('d.deck.md', `## Slide 1\nlayout: inexistente\nTitle: T\n`)
    const res = await slides(deck, { out: '-' })
    expect(res.code).toBe(0)
    expect(res.out).toContain('<!DOCTYPE html>')
    expect(res.json.warnings.some(w => /layout desconocido/.test(w))).toBe(true)
  })

  it('--strict --out - con warning => exit 1, stdout vacio, warnings a stderr', async () => {
    const deck = write('d.deck.md', `## Slide 1\nlayout: inexistente\nTitle: T\n`)
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await slides(deck, { out: '-', strict: true })
    spy.mockRestore()
    expect(res.code).toBe(1)
    expect(res.out).toBe('')
    expect(res.json.warnings.some(w => /layout desconocido/.test(w))).toBe(true)
  })

  it('--strict --out - SIN warnings => stdout HTML, exit 0', async () => {
    const deck = write('d.deck.md', `## Slide 1\nTitle: Limpio\n`)
    const res = await slides(deck, { out: '-', strict: true })
    expect(res.code).toBe(0)
    expect(res.out).toContain('<!DOCTYPE html>')
    expect(res.out).toContain('Limpio')
  })

  it('--no-inline-images rechaza src con caracteres peligrosos (warning + alt, sin src)', async () => {
    const png = minPng()
    const deck = write('ni.deck.md', `## Slide 1\nTitle: Ni\nImage: javascript:x.png|X\n`)
    writeImage('javascript:x.png', png)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html'), noInlineImages: true })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toContain('src="javascript:x.png"')
    expect((res.json && res.json.warnings).some(w => /caracteres no permitidos/.test(w))).toBe(true)
  })

  it('--no-inline-images acepta src relativa segura', async () => {
    const png = minPng()
    const deck = write('ni.deck.md', `## Slide 1\nTitle: Ni\nImage: assets/a.png|A\n`)
    writeImage('assets/a.png', png)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html'), noInlineImages: true })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).toContain('src="assets/a.png"')
  })

  it('imagen > 2 MB via statSync (sin leer) => warning + alt, no agota RAM', async () => {
    const deck = write('big.deck.md', `## Slide 1\nTitle: Big\nImage: assets/gigante.png|G\n`)
    const real = path.join(tmpDir, 'assets/gigante.png')
    fs.ensureDirSync(path.dirname(real))
    fs.writeFileSync(real, minPng()) // archivo real chico para que resuelva; stat miente el tamaño
    const io = {
      readFile: (p, e) => fs.promises.readFile(p, e),
      statSync: () => ({ isFile: () => true, size: 3 * 1024 * 1024 }), // 3 MB > 2 MB
      realpathSync: (p) => p,
      existsSync: fs.existsSync.bind(fs),
      pathExists: fs.pathExists.bind(fs),
      readJson: fs.readJson.bind(fs),
    }
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') }, io)
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toContain('data:image')
    expect((res.json && res.json.warnings).some(w => /supera 2 MB/.test(w))).toBe(true)
  })

  it('imagen no regular (directorio) => warning, no se lee', async () => {
    const deck = write('dir.deck.md', `## Slide 1\nTitle: Dir\nImage: assets|A\n`)
    fs.ensureDirSync(path.join(tmpDir, 'assets'))
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toContain('data:image')
    expect((res.json && res.json.warnings).some(w => /no es un archivo regular/.test(w))).toBe(true)
  })

  it('limite total 6 MB: cuatro imagenes de 2 MB cada una => cuarta omitida (statSync, sin leer)', async () => {
    const deck = write('total.deck.md', `## Slide 1\nTitle: T1\nImage: a.png|A\n## Slide 2\nTitle: T2\nImage: b.png|B\n## Slide 3\nTitle: T3\nImage: c.png|C\n## Slide 4\nTitle: T4\nImage: d.png|D\n`)
    for (const f of ['a.png','b.png','c.png','d.png']) fs.writeFileSync(path.join(tmpDir, f), pngBig(1.6))
    let statCalls = 0
    const io = {
      readFile: (p, e) => fs.promises.readFile(p, e),
      statSync: (p) => { statCalls++; return fs.statSync(p) },
      realpathSync: (p) => p,
      existsSync: fs.existsSync.bind(fs),
      pathExists: fs.pathExists.bind(fs),
      readJson: fs.readJson.bind(fs),
    }
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') }, io)
    expect(res.code).toBe(0)
    expect(statCalls).toBeGreaterThanOrEqual(2) // se stat antes de leer
    const html = fs.readFileSync(res.out, 'utf8')
    expect((res.json && res.json.warnings).filter(w => /l[ií]mite total/i.test(w)).length).toBe(1)
  })

  it('ruta absoluta fuera del deckDir => rechazada (warning)', async () => {
    const png = minPng()
    const fuera = path.join(os.tmpdir(), 'fuera-slides.png')
    fs.writeFileSync(fuera, png)
    const deck = write('abs.deck.md', `## Slide 1\nTitle: Abs\nImage: ` + fuera + '|A\n')
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toContain('data:image')
    expect((res.json && res.json.warnings).some(w => /conten|fuera|acceso/.test(w))).toBe(true)
  })

  it('symlink que escapa del deckDir => rechazado (warning)', async () => {
    const png = minPng()
    const target = path.join(os.tmpdir(), 'symlink-target-slides.png')
    fs.writeFileSync(target, png)
    const link = path.join(tmpDir, 'escapa.png')
    try { fs.symlinkSync(target, link) } catch { /* win32 puede requerir privilegios; si falla, saltamos asercion de symlink */ }
    const deck = write('sym.deck.md', `## Slide 1\nTitle: Sym\nImage: escapa.png|S\n`)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    // si el symlink se creo y apunta fuera, se rechaza; si no se pudo crear, archivo inexistente => warning
    const tieneWarning = (res.json && res.json.warnings).some(w => /conten|fuera|acceso|inaccesible/.test(w))
    expect(tieneWarning || html.indexOf('data:image') === -1).toBe(true)
  })

  it('inyeccion via --title en <title> sale escapada', async () => {
    const deck = write('t.deck.md', `## Slide 1\nTitle: T\n`)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html'), title: '</title><script>alert(1)</script>' })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toMatch(/<\/title><script>/)
    expect(html).toContain('&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('frontmatter title con <style> inyeccion sale escapado en <title>', async () => {
    const deck = write('fm.deck.md', `---\ntitle: <style>body{}</style>\n---\n\n## Slide 1\nTitle: T\n`)
    const res = await slides(deck, { out: path.join(tmpDir, 'out.html') })
    expect(res.code).toBe(0)
    const html = fs.readFileSync(res.out, 'utf8')
    expect(html).not.toMatch(/<style>body/)
    expect(html).toContain('&lt;style&gt;body{}&lt;/style&gt;')
  })

  it('--strict --dry-run con warning => exit 1', async () => {
    const deck = write('d.deck.md', `## Slide 1\nlayout: inexistente\nTitle: T\n`)
    const res = await slides(deck, { dryRun: true, strict: true })
    expect(res.code).toBe(1)
  })

  it('--json en error devuelve JSON objeto (code 2) sin texto humano en out', async () => {
    const res = await slides(path.join(tmpDir, 'noexiste.deck.md'), { json: true })
    expect(res.code).toBe(2)
    expect(res.json.code).toBe(2)
    expect(typeof res.json.error).toBe('string')
    expect(typeof res.out).toBe('string')
  })

  it('--strict con warning en archivo => exit 1, no escribe el archivo', async () => {
    const deck = write('d.deck.md', `## Slide 1\nlayout: inexistente\nTitle: T\n`)
    const outp = path.join(tmpDir, 's.html')
    const res = await slides(deck, { strict: true, out: outp })
    expect(res.code).toBe(1)
    expect(fs.existsSync(outp)).toBe(false)
  })

  it('fixture minimo --out - => HTML con 2 slides y 1 visible', async () => {
    const res = await slides('src/lib/__fixtures__/minimo.deck.md', { out: '-' })
    expect(res.code).toBe(0)
    expect(res.out).toContain('<!DOCTYPE html>')
    expect(res.out).toContain('Deck Minimo')
    const slideDivs = (res.out.match(/<div class="slide[^>]*>/g) || [])
    expect(slideDivs.length).toBe(2)
    expect(slideDivs.filter(d => !d.includes('hidden')).length).toBe(1)
    expect(slideDivs.filter(d => d.includes('hidden')).length).toBe(1)
  })
})
