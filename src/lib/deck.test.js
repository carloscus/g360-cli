import fs from 'fs'
import { describe, it, expect } from 'vitest'
import { parseDeck, normalizeInput } from './deck.js'

describe('deck.js - parser', () => {
  it('normaliza BOM y CRLF a LF', () => {
    const t = normalizeInput('\uFEFFa\r\nb\r\nc')
    expect(t).toBe('a\nb\nc')
  })

  it('deck minimo 2 slides => 2 slides, metas y warnings vacios', () => {
    const text = `---\ndeck: Minimo\n---\n\n## Slide 1\nlayout: title\nTitle: Uno\n\n## Slide 2\nlayout: title-content\nTitle: Dos\nBody:\n- item\n`
    const { meta, slides, warnings } = parseDeck(text)
    expect(meta.deck).toBe('Minimo')
    expect(slides.length).toBe(2)
    expect(slides[0].n).toBe(1)
    expect(slides[1].n).toBe(2)
    expect(slides[0].title).toBe('Uno')
    expect(slides[1].layout).toBe('title-content')
    expect(slides[1].bodyItems.length).toBe(1)
    expect(warnings).toEqual([])
  })

  it('sin ## Slide N => error de formato (dialecto B)', () => {
    const text = `---\ntitle: Outlook\nstructure:\n  - ink: [1]\n---\n\n# Slide 1 - Cover\n- Title: Hola\n`
    const { slides, warnings } = parseDeck(text)
    expect(slides.length).toBe(0)
    expect(warnings[0]).toMatch(/Formato no reconocido/)
    expect(warnings[0]).toMatch(/## Slide N/)
  })

  it('claves case-insensitive y layout invalido => warning + fallback', () => {
    const text = `## Slide 1\nLAYOUT: Inexistente\nCanvas: INVALIDO\nTitle: X\n`
    const { slides, warnings } = parseDeck(text)
    expect(slides[0].layout).toBe('title-content')
    expect(slides[0].canvas).toBe('paper')
    expect(warnings.some(w => /layout desconocido/.test(w))).toBe(true)
    expect(warnings.some(w => /canvas desconocido/.test(w))).toBe(true)
  })

  it('bloques multiples y filas con marca/flecha', () => {
    const text = `## Slide 1\nTitle: T\nBlock: card-grid\nA | B\n!C | D\nBlock: process\nX | Y\n->\nZ | W\n`
    const { slides } = parseDeck(text)
    expect(slides[0].blocks.length).toBe(2)
    expect(slides[0].blocks[0].type).toBe('card-grid')
    expect(slides[0].blocks[0].rows[1].isMarked).toBe(true)
    expect(slides[0].blocks[1].type).toBe('process')
    expect(slides[0].blocks[1].rows[1].isArrow).toBe(true)
  })

  it('bloque desconocido => freeform + warning', () => {
    const text = `## Slide 1\nTitle: T\nBlock: inexistente\nfila libre\n`
    const { slides, warnings } = parseDeck(text)
    expect(slides[0].blocks[0].type).toBe('freeform')
    expect(warnings.some(w => /desconocido/.test(w) && /freeform/.test(w))).toBe(true)
  })

  it('frontmatter alias title -> deck; clave desconocida sin warning', () => {
    const text = `---\ntitle: Alias Deck\nmotif: algo\n---\n\n## Slide 1\nTitle: X\n`
    const { meta, warnings } = parseDeck(text)
    expect(meta.deck).toBe('Alias Deck')
    expect(warnings.some(w => /motif/.test(w))).toBe(false)
  })

  it('falta Title y Statement => warning', () => {
    const text = `## Slide 1\nlayout: title-content\nBrief: solo brief\n`
    const { warnings } = parseDeck(text)
    expect(warnings.some(w => /falta Title y Statement/.test(w))).toBe(true)
  })

  it('clave desconocida se conserva como nota interna', () => {
    const text = `## Slide 1\nTitle: T\nFoo: valor raro\n`
    const { slides } = parseDeck(text)
    expect(slides[0].ignoredKey.length).toBe(1)
    expect(slides[0].ignoredKey[0].key).toBe('foo')
    expect(slides[0].ignoredKey[0].value).toBe('valor raro')
  })

  it('renumeracion: orden de aparicion, duplicados no son error', () => {
    const text = `## Slide 5\nTitle: A\n## Slide 2\nTitle: B\n## Slide 9\nTitle: C\n`
    const { slides } = parseDeck(text)
    expect(slides.map(s => s.n)).toEqual([1, 2, 3])
    expect(slides.map(s => s.title)).toEqual(['A', 'B', 'C'])
  })

  it('freeform => un warning por deck', () => {
    const text = `## Slide 1\nTitle: T\nBlock: freeform\nlinea 1\nlinea 2\n## Slide 2\nTitle: U\nBlock: freeform\nlinea 3\n`
    const { warnings } = parseDeck(text)
    const fw = warnings.filter(w => /freeform/.test(w))
    expect(fw.length).toBe(1)
  })

  it('imagen ruta|alt se parsea', () => {
    const text = `## Slide 1\nTitle: T\nImage: img/logo.png|Logo de la empresa\n`
    const { slides } = parseDeck(text)
    expect(slides[0].image.path).toBe('img/logo.png')
    expect(slides[0].image.alt).toBe('Logo de la empresa')
  })

  it('Body con lista vs parrafo libre', () => {
    const t1 = `## Slide 1\nTitle: T\nBody:\n- a\n- b\n`
    const t2 = `## Slide 1\nTitle: T\nBody:\nEste es un parrafo libre\ncon dos lineas\n`
    const s1 = parseDeck(t1).slides[0]
    const s2 = parseDeck(t2).slides[0]
    expect(s1.bodyItems.length).toBe(2)
    expect(s2.body).toBe('Este es un parrafo libre\ncon dos lineas')
  })

  it('clave desconocida genera warning "clave ignorada" y se conserva', () => {
    const { slides, warnings } = parseDeck(`## Slide 1\nTitle: T\nFoo: bar\n`)
    expect(slides[0].ignoredKey[0].key).toBe('foo')
    expect(slides[0].ignoredKey[0].value).toBe('bar')
    expect(warnings.some(w => /clave ignorada/.test(w))).toBe(true)
  })

  it('valor en misma linea de Body/Left/Right se respeta', () => {
    const s = parseDeck(`## Slide 1\nTitle: T\nBody: texto mismo cuerpo\nLeft: col izquierda\nRight: col derecha\n`).slides[0]
    expect(s.body).toBe('texto mismo cuerpo')
    expect(s.leftColumn).toBe('col izquierda')
    expect(s.rightColumn).toBe('col derecha')
  })

  it('prefijo - en filas de bloque se ignora', () => {
    const s = parseDeck(`## Slide 1\nTitle: T\nBlock: card-grid\n- A | B\n`).slides[0]
    expect(s.blocks[0].rows[0].cells).toEqual(['A', 'B'])
  })

  it('densidad: Body > 40 palabras genera warning', () => {
    const cuerpo = 'palabra '.repeat(45)
    const w = parseDeck(`## Slide 1\nTitle: T\nBody:\n${cuerpo}\n`).warnings
    expect(w.some(x => /densidad.*palabras/.test(x))).toBe(true)
  })

  it('densidad: tabla > 8 filas genera warning', () => {
    const filas = Array.from({ length: 10 }, (_, i) => 'c' + i + ' | v').join('\n')
    const w = parseDeck(`## Slide 1\nTitle: T\nBlock: table\n${filas}\n`).warnings
    expect(w.some(x => /densidad.*tabla/.test(x))).toBe(true)
  })

  it('fixture minimo.deck.md => 2 slides, sin warnings', () => {
    const text = fs.readFileSync('./src/lib/__fixtures__/minimo.deck.md', 'utf8')
    const { slides, warnings } = parseDeck(text)
    expect(slides.length).toBe(2)
    expect(slides[0].n).toBe(1)
    expect(slides[0].title).toBe('Diapositiva 1')
    expect(slides[1].n).toBe(2)
    expect(slides[1].title).toBe('Contenido')
    expect(slides[1].bodyItems.length).toBe(2)
    expect(warnings).toEqual([])
  })
})
