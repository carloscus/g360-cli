/**
 * @file commands/slides.js
 * Comando `g360 slides <deck.md> [opciones]` — HTML autocontenido desde .deck.md.
 *
 * IO inyectable ({readFile, writeFile, log, exists}) para tests sin fs real.
 * Seguridad E2: imagenes confinadas al directorio del deck (realpath), MIME por
 * magic bytes, SVG no embebido v1, límites 2 MB/img y 6 MB total.
 * Determinista: sin Date, sin random, salida LF UTF-8.
 */

import fs from 'fs-extra'
import path from 'path'
import { fileURLToPath } from 'url'
import { parseDeck } from '../lib/deck.js'
import { renderDeck } from '../lib/slides-html.js'
import { resolveTheme, buildThemeVars, validateThemeContrast,
  isThemeAllowed, buildThemeWhitelist, extractBrandColors, readBrandJson,
  detectBrandFromSkill, findBrandDir, DEFAULT_THEME } from '../lib/deck-brand.js'
import { DEFAULTS } from '../lib/deck-defaults.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** Magia de MIME por bytes iniciales. */
const MAGIC = {
  png: [0x89, 0x50, 0x4e, 0x47],
  jpg: [0xff, 0xd8, 0xff],
  gif: [0x47, 0x49, 0x46],
  webp: null, // se comprueba el contenedor RIFF+WEBP abajo
}
function mimeFromBytes(buf){
  if(!buf || buf.length < 4) return null
  const b = Array.from(buf.slice(0, 4))
  if (b[0]===0x89 && b[1]===0x50 && b[2]===0x4e && b[3]===0x47) return 'png'
  if (b[0]===0xff && b[1]===0xd8 && b[2]===0xff) return 'jpeg'
  if (b[0]===0x47 && b[1]===0x49 && b[2]===0x46 && b[3]===0x46) return 'gif'
  // WEBP: RIFF .... WEBP
  if (b[0]===0x52 && b[1]===0x49 && b[2]===0x46 && b[3]===0x46 && buf.length >= 12) {
    const riff = buf.slice(0, 12).toString('latin1')
    if (/^RIFF....WEBP/.test(riff)) return 'webp'
  }
  return null
}

/** Contencion de ruta: resuelve relativa al dir del deck, rechaza abs/../symlink fuera. */
function resolveImagePath(deckDir, imgPath, realpathSync){
  const p = path.isAbsolute(imgPath)
    ? path.resolve(imgPath)
    : path.resolve(deckDir, imgPath)
  let real
  try { real = realpathSync(p) } catch { return null }
  const deckReal = realpathSync(deckDir)
  const rel = path.relative(deckReal, real)
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null
  return real
}

function readImageBuffer(realPath, readFileSync){
  try {
    return readFileSync(realPath)
  } catch { return null }
}

function dataUriFromBuffer(buf, mime){
  const head = 'data:image/'+mime+';base64,'
  const b64 = Buffer.from(buf).toString('base64')
  return head + b64
}

/**
 * Ejecuta el comando. Devuelve { code, out, json }.
 * @param {string} deckPath - ruta al .deck.md
 * @param {Object} opts - {out, title, theme, noBrand, noInlineImages, json, strict, dryRun}
 * @param {Object} io - {readFile, writeFile, exists, log, realpathSync, readFileSync} (inyectable; default fs-extra)
 */
export async function slides(deckPath, opts = {}, io = {}) {
  const {
    out = null, title = null, theme: cliTheme = null,
    noBrand = false, noInlineImages = false,
    json = false, strict = false, dryRun = false,
  } = opts
  const warnings = []

  const exists = io.exists || fs.existsSync
  const writeFile = io.writeFile || fs.outputFileSync
  const log = io.log || console.log
  const logErr = io.log || console.error
  const realpathSync = io.realpathSync || fs.realpathSync.bind(fs)
  const statSync = io.statSync || fs.statSync.bind(fs)
  const readFileSync = io.readFileSync || fs.readFileSync.bind(fs)

  const deckAbs = path.resolve(process.cwd(), deckPath)
  const deckDir = path.dirname(deckAbs)
  const base = path.basename(deckAbs, '.md').replace(/\.deck$/i, '')
  const defaultOut = path.join(deckDir, base + '.slides.html')

  // Validacion de entrada
  if (!deckPath || !/\.md$/i.test(deckPath)) {
    return { code: 2, out: 'Uso: g360 slides <deck.md> [--out <ruta>]', json: { code: 2, error: 'extension invalida' } }
  }
  if (!(await (io.pathExists || fs.pathExists)(deckAbs))) {
    return { code: 2, out: 'Archivo no encontrado: ' + deckAbs, json: { code: 2, error: 'archivo no encontrado' } }
  }

  // Leer y parsear
  let text
  try { text = await (io.readFile ? io.readFile(deckAbs, 'utf8') : fs.readFileSync(deckAbs, 'utf8')) } catch (e) {
    return { code: 2, out: 'No se pudo leer: ' + e.message, json: { code: 2, error: e.message } }
  }
  const ast = parseDeck(text)
  warnings.push(...ast.warnings)

  // Formato no reconocido (dialecto B / sin ## Slide N) => exit 2 con hint
  if (ast.slides.length === 0 && ast.warnings.some(w => /Formato no reconocido/.test(w))) {
    const msg = ast.warnings[0]
    if (json) return { code: 2, out: JSON.stringify({ out: null, slides: 0, warnings: [msg] }, null, 2), json: { code: 2, error: msg } }
    return { code: 2, out: msg, json: { code: 2, error: msg } }
  }

  // Resolucion de tema
  let skill = null
  try {
    const skillPath = path.join(deckDir, 'skill.json')
    if (await (io.pathExists || fs.pathExists)(skillPath)) skill = await (io.readJson || fs.readJson)(skillPath)
  } catch {}
  const detected = detectBrandFromSkill(skill)
  const frontmatterTheme = ast.meta.theme || null
  const themeRes = resolveTheme({ cliTheme, frontmatterTheme, skill, warnings })
  if (!themeRes.allowed && cliTheme) warnings.push('Tema no permitido; se usa '+themeRes.theme)

  // Brand / colores
  let brandVars = {}
  if (!noBrand) {
    // brand.json: deckDir primero, luego projectDir (precedencia E2)
    const brandDir = findBrandDir(deckDir)
    let brand = null
    try {
      brand = await readBrandJson({ existsSync: exists, readJsonSync: (p) => (io.readJson ? io.readJson(p) : fs.readJsonSync(p)) }, brandDir)
    } catch {}
    const extracted = extractBrandColors(brand)
    warnings.push(...extracted.warnings)
    brandVars = buildThemeVars(themeRes.theme, extracted.colors)
  }
  const contrast = validateThemeContrast(brandVars)
  if (!contrast.ok) warnings.push('Contraste AA: ' + contrast.issues.map(i => i.pair + ' ' + i.ratio + ':' + i.required).join('; '))

  // Imagenes: recopilar y embebir (si corresponde)
  const imageMetas = []
  let totalBytes = 0
  for (const s of ast.slides) {
    if (s.image) imageMetas.push({ slide: s.n, img: s.image })
  }
  const REL_SRC_OK = /^[A-Za-z0-9._\/\\-]+$/
  const MAX_IMAGE_BYTES = DEFAULTS.maxImageMB * 1024 * 1024
  const MAX_TOTAL_BYTES = DEFAULTS.maxTotalImagesMB * 1024 * 1024

  function statImage(real, statSync){
    try {
      const st = statSync(real)
      return st
    } catch { return null }
  }
  const images = {}
  for (const im of imageMetas) {
    const real = resolveImagePath(deckDir, im.img.path, realpathSync)
    if (!real) {
      warnings.push('Imagen fuera de contencion o inaccesible: ' + im.img.path + ' (slide ' + im.slide + ')')
      continue
    }
    const st = statImage(real, statSync)
    if (!st || !st.isFile()) {
      warnings.push('Imagen no es un archivo regular: ' + im.img.path + ' (slide ' + im.slide + ')')
      continue
    }
    if (st.size > MAX_IMAGE_BYTES) {
      warnings.push('Imagen supera 2 MB: ' + im.img.path + ' (slide ' + im.slide + ')')
      continue
    }
    if (totalBytes + st.size > MAX_TOTAL_BYTES) {
      warnings.push('Límite total de imagenes (6 MB) alcanzado; se omite: ' + im.img.path)
      continue
    }
    const buf = readImageBuffer(real, readFileSync)
    if (!buf) { warnings.push('No se pudo leer imagen: ' + im.img.path); continue }
    const mime = mimeFromBytes(buf)
    if (!mime || !(mime === 'png' || mime === 'jpeg' || mime === 'gif' || mime === 'webp')) {
      warnings.push('MIME no soportado para imagen: ' + im.img.path + ' (slide ' + im.slide + ')')
      continue
    }
    totalBytes += buf.length
    images[im.img.path] = {
      dataUri: noInlineImages ? null : dataUriFromBuffer(buf, mime),
      src: null,
      alt: im.img.alt,
      mime,
    }
    if (noInlineImages) {
      const rel = path.relative(realpathSync(deckDir), real).replace(/\\/g, '/')
      if (!REL_SRC_OK.test(rel)) {
        warnings.push('Src de imagen rechazado (caracteres no permitidos): ' + rel + ' (slide ' + im.slide + ')')
        images[im.img.path].src = null
      } else {
        images[im.img.path].src = rel
      }
    }
  }

  // Adjuntar dataUri/src a los slides para el render
  for (const s of ast.slides) {
    if (s.image && images[s.image.path]) {
      s.image.dataUri = images[s.image.path].dataUri
      s.image.src = images[s.image.path].src
    }
  }

  // Determinismo: sin paths absolutos en HTML (renderDeck usa dataUri o src relativa)
  const docTitle = title || ast.meta.deck || ast.meta.title || 'Diapositiva'
  const html = renderDeck(ast, {
    theme: themeRes.theme, brandVars, titleOverride: docTitle,
    inlineImages: !noInlineImages, noBrand, warnings,
  })

  // Salidas mutuamente excluyentes (E3)
  if (out === '-' && json) return { code: 2, out: '--json y --out - son mutuamente excluyentes', json: { code: 2, error: 'mutex json/out-' } }
  if (out === '-' && dryRun) return { code: 2, out: '--dry-run y --out - son mutuamente excluyentes', json: { code: 2, error: 'mutex dry-run/out-' } }

  // Destino real de escritura: --out <ruta> si se paso, defaultOut si no.
  const outTarget = out ? path.resolve(process.cwd(), out) : defaultOut
  const result = { out: outTarget, slides: ast.slides.length, warnings }

  // --strict se evalua ANTES de escribir (modo archivo): si strict + warnings => exit 1 SIN escribir
  const strictFail = strict && warnings.length

  if (out !== '-') {
    // modo archivo: listar warnings a stderr siempre (spec 4.5)
    warnings.forEach(function(w){ logErr('WARNING: ' + w) })
    if (strictFail) {
      const strictResult = { ...result, code: 1 }
      return { code: 1, out: json ? JSON.stringify(strictResult, null, 2) : 'strict: hay ' + warnings.length + ' warning(s)', json: strictResult }
    }
  }

  if (dryRun) {
    logErr('DRY RUN: se parsearon ' + ast.slides.length + ' slide(s); no se escribio nada.')
    if (strictFail) return { code: 1, out: json ? JSON.stringify({...result, code: 1}, null, 2) : 'strict: hay ' + warnings.length + ' warning(s)', json: {...result, code: 1} }
    return { code: 0, out: json ? JSON.stringify(result, null, 2) : '', json: result }
  }

  if (out === '-') {
    // stdout = solo HTML puro; logs y warnings a stderr
    if (warnings.length) warnings.forEach(function(w){ logErr('WARNING: ' + w) })
    if (strictFail) return { code: 1, out: '', json: {...result, code: 1} }
    return { code: 0, out: html, json: result }
  }

  // Escribir archivo (unico) -- strict ya se evaluo arriba y no hay fallo
  try {
    writeFile(outTarget, html)
  } catch (e) {
    return { code: 2, out: 'No se pudo escribir: ' + e.message, json: { code: 2, error: e.message } }
  }
  logErr('Slides generados: ' + outTarget + ' (' + ast.slides.length + ' slide(s))')
  return { code: 0, out: json ? JSON.stringify(result, null, 2) : outTarget, json: result }
}
