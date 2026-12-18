import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs-extra'
import os from 'node:os'
import path from 'path'
import { findBrandDir, MAX_BRAND_LEVELS, extractBrandColors, normalizeColor } from './deck-brand.js'

let tmpDir
beforeEach(async () => { tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-brand-')) })
afterEach(async () => { await fs.remove(tmpDir) })

describe('lib/deck-brand.js - seguridad', () => {
  it('MAX_BRAND_LEVELS esta acotado (5)', () => {
    expect(MAX_BRAND_LEVELS).toBe(5)
  })

  it('findBrandDir para en .git y no sube hasta la raiz del disco', async () => {
    const projectDir = path.join(tmpDir, 'proyecto')
    const deckDir = path.join(projectDir, 'decks', 'sub')
    await fs.ensureDir(deckDir)
    await fs.ensureDir(path.join(projectDir, '.git'))
    await fs.writeFile(path.join(projectDir, 'brand.json'), '{"colours":{}}')
    // brand.json tambien en raiz del disco simulado (tmp) para asegurar que no llega hasta arriba
    await fs.writeFile(path.join(tmpDir, 'brand.json'), '{"colours":{"bg":"#000000"}}')

    const res = findBrandDir(deckDir)
    expect(res).toBe(projectDir) // se detuvo en .git del proyecto
  })

  it('findBrandDir no sube mas de MAX_BRAND_LEVELS niveles', async () => {
    const deep = path.join(tmpDir, 'a', 'b', 'c', 'd', 'e', 'f', 'g')
    await fs.ensureDir(deep)
    await fs.writeFile(path.join(tmpDir, 'brand.json'), '{"colours":{}}')
    const res = findBrandDir(deep)
    // debe devolver deckDir (no encontro brand.json dentro de 5 niveles ni .git)
    expect(res).toBe(deep)
  })

  it('color malicioso con ; se ignora con warning y sin ecoar valor crudo', () => {
    const { colors, warnings } = extractBrandColors({ colours: { bg: 'red;background:url(x)' } })
    expect(colors.bg).toBeUndefined()
    expect(warnings.length).toBe(1)
    expect(warnings[0]).not.toContain('red;background:url(x)') // no ecoa el valor crudo
    expect(/invalido/.test(warnings[0])).toBe(true)
  })

  it('color malicioso con } se ignora y CSS no contiene ese char', () => {
    const { colors, warnings } = extractBrandColors({ colours: { accent: '}/* xss */' } })
    expect(colors.accent).toBeUndefined()
    expect(warnings[0]).not.toContain('}/* xss */')
  })

  it('color malicioso con url( se ignora', () => {
    const { colors, warnings } = extractBrandColors({ colours: { text: 'url(javascript:x)' } })
    expect(colors.text).toBeUndefined()
    expect(warnings.length).toBe(1)
  })

  it('color malicioso con </style> se ignora', () => {
    const { colors, warnings } = extractBrandColors({ colours: { bg: '</style><script>alert(1)</script>' } })
    expect(colors.bg).toBeUndefined()
    expect(warnings[0]).not.toContain('</style>')
  })

  it('normalizeColor rechaza ;, }, url(, </style>', () => {
    for (const bad of ['red;background:url(x)', '}/*', 'url(javascript:x)', '</style>', 'red\nbackground:blue']) {
      expect(normalizeColor(bad)).toBeNull()
    }
  })

  it('colores validos siguen funcionando', () => {
    const { colors } = extractBrandColors({ colours: { bg: '#FFFFFF', accent: '#008254' } })
    expect(colors.bg).toBe('#ffffff')
    expect(colors.accent).toBe('#008254')
  })
})
