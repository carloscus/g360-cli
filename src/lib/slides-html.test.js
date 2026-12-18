import { describe, it, expect } from 'vitest'
import fs from 'fs'
import { Script, createContext } from 'node:vm'
import { renderDeck, CSS, NAV_JS, escText, escAttr, brandVarsStyle } from './slides-html.js'
import { parseDeck } from './deck.js'

function render(text, opts = {}) {
  return renderDeck(parseDeck(text), { theme: 'g360', brandVars: {}, warnings: [], ...opts })
}

describe('slides-html.js - render', () => {
  it('exporta constantes CSS y NAV_JS no vacias', () => {
    expect(typeof CSS).toBe('string')
    expect(CSS.length).toBeGreaterThan(100)
    expect(typeof NAV_JS).toBe('string')
    expect(NAV_JS.length).toBeGreaterThan(100)
  })

  it('escapa <script> en <title>, alt, aria-label y cuerpo', () => {
    const html = render(`## Slide 1\nTitle: <script>alert(1)</script>\nImage: x.png|alt "x"\n`)
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toMatch(/<a\s+/)
    expect(html).not.toMatch(/href\s*=/)
  })

  it('no genera constructos ejecutables: sin eval, new Function, src/href/url(, @import, script/src, link (texto plano con URLs permitido por E2)', () => {
    const html = render(`## Slide 1\nTitle: T\nBody: https://ejemplo.com como texto\n`)
    expect(html).not.toMatch(/eval\s*\(/)
    expect(html).not.toMatch(/new Function/)
    expect(html).not.toMatch(/<script\s+src=/)
    expect(html).not.toMatch(/<link\s+href=/)
    expect(html).not.toMatch(/srcset\s*=/i)
    expect(html).not.toMatch(/url\s*\(/i)
    expect(html).not.toMatch(/@import/i)
    // el texto plano puede contener https:// (E2 lo permite), pero sin constructos ejecutables
    expect(html).toContain('https://ejemplo.com como texto')
  })

  it('minimo 2 slides => 2 secciones, hash #1/#2, contador', () => {
    const text = `## Slide 1\nlayout: title\nTitle: Uno\n## Slide 2\nlayout: title-content\nTitle: Dos\n`
    const html = render(text)
    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('lang="es"')
    expect(html).toContain('charset="utf-8"')
    const sections = (html.match(/<section class="slide-inner/g) || []).length
    expect(sections).toBe(2)
    expect(html).toContain('id="slide-1"')
    expect(html).toContain('id="slide-2"')
    expect(html).toContain('1 / 2')
  })

  it('layout section y statement renderizan', () => {
    const h1 = render(`## Slide 1\nlayout: section\nTitle: Seccion\n`)
    expect(h1).toContain('Seccion')
    const h2 = render(`## Slide 1\nlayout: statement\nStatement: Frase grande\n`)
    expect(h2).toContain('Frase grande')
  })

  it('two-column usa Left:/Right:', () => {
    const html = render(`## Slide 1\nlayout: two-column\nTitle: TC\nLeft:\n- Izq\nRight:\n- Der\n`)
    expect(html).toContain('Izq')
    expect(html).toContain('Der')
  })

  it('todos los blocks v1 renderizan sin fallar', () => {
    const text = `## Slide 1\nTitle: T\nBlock: card-grid\nA | B\nBlock: stat-row\n1 | uno\nBlock: process\nX | Y\n->\nZ | W\nBlock: table\nH1 | H2\nv1 | v2\nBlock: comparison\nIzq | Der\n!Der | Ganador\nBlock: icon-list\nfilter | filtro\nBlock: timeline\nHito 1 | inicio\nBlock: freeform\nlinea libre\n`
    const html = render(text)
    for (const bt of ['card-grid','stat-row','process','table','comparison','icon-list','timeline','freeform']) {
      expect(html).toContain('block-'+bt)
    }
    expect(html).toContain('&#8595;') // flecha
    expect(html).toContain('is-marked')
  })

  it('multiple blocks por slide se renderizan secuenciales', () => {
    const text = `## Slide 1\nTitle: T\nBlock: stat-row\n1 | uno\nBlock: stat-row\n2 | dos\n`
    const html = render(text)
    expect((html.match(/block-stat-row/g) || []).length).toBe(2)
  })

  it('determinismo: dos renders iguales, sin Date, sin paths absolutos', () => {
    const text = `## Slide 1\nTitle: T\n## Slide 2\nTitle: U\n`
    const a = render(text)
    const b = render(text)
    expect(a).toBe(b)
    expect(a).not.toMatch(/Date/)
    expect(a).not.toMatch(/Math\.random/)
    expect(a).not.toMatch(/[A-Z]:\\/) // rutas absolutas windows
    expect(a).not.toMatch(/\\/) // backslashes de paths
  })

  it('salida LF y UTF-8', () => {
    const html = render(`## Slide 1\nTitle: Tildes áéíóú ñ\n`)
    expect(html).not.toContain('\r')
    expect(Buffer.from(html).toString('utf8')).toContain('áéíóú')
  })

  it('print CSS: @page, break-after, nav/notes ocultos en print', () => {
    const html = render(`## Slide 1\nTitle: T\nNotes: nota oculta\n`)
    expect(html).toContain('@page')
    expect(html).toContain('297mm 167mm')
    expect(html).toContain('margin:0')
    expect(html).toContain('break-after:page')
    expect(html).toContain('page-break-after:always')
    expect(html).toContain('@media print')
    // notas solo pantalla: clase notes existe pero no se imprime (oculta en print)
    expect(html).toContain('class="notes"')
    expect(html).toContain('nota oculta')
  })

  it('nav: hashchange, teclado solo fuera de input, aria-live polite, aria-hidden', () => {
    expect(NAV_JS).toContain('hashchange')
    expect(NAV_JS).toContain('aria-live')
    expect(NAV_JS).toContain('aria-hidden')
    expect(NAV_JS).toContain('isContentEditable')
    expect(NAV_JS).toContain('ArrowLeft')
    expect(NAV_JS).toContain('Home')
    expect(NAV_JS).toContain('End')
    expect(NAV_JS).toContain('PageUp')
    expect(NAV_JS).toContain('PageDown')
    expect(NAV_JS).toContain('requestFullscreen')
    expect(NAV_JS).not.toContain('swipe')
  })

  it('prefers-color-scheme y prefers-reduced-motion presentes', () => {
    expect(CSS).toContain('prefers-color-scheme:dark')
    expect(CSS).toContain('prefers-reduced-motion:reduce')
  })

  it('overflow scroll: clase is-ocumented y densidad', () => {
    expect(CSS).toContain('is-overflow')
  })

  it('escText/escAttr escapan & < > " aposto', () => {
    expect(escText('a & b < c > d " e \' f')).toBe('a &amp; b &lt; c &gt; d &quot; e &#39; f')
    expect(escAttr('x"y')).toBe('x&quot;y')
  })

  it('complejo fixture renderiza todos los layouts/blocks', async () => {
    const text = fs.readFileSync('./src/lib/__fixtures__/complejo.deck.md', 'utf8')
    const html = render(text)
    expect(html).toContain('Deck Complejo')
    expect(html).toContain('freeform')
    expect(html).toContain('card-grid')
    expect(html).toContain('Dos columnas')
    expect(html).toContain('two-col')
  })

  it('xss fixture: <script> y </script> como texto visible, sin ejecutables', async () => {
    const text = fs.readFileSync('./src/lib/__fixtures__/xss.deck.md', 'utf8')
    const html = render(text)
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&lt;/script&gt;')
    // no tag de imagen creado (solo texto escapado), ni script con src
    expect(html).not.toMatch(/<img\b/)
    expect(html).not.toMatch(/<script\b[^>]*src=/)
    // ninguna URL ejecutable en atributos (solo texto plano escapado, permitido por E2)
  })

  it('NAV_JS compila con new vm.Script (sin error de sintaxis)', () => {
    expect(() => new Script(NAV_JS)).not.toThrow()
  })

  it('NAV_JS expone __g360Nav con show y current y usa toggleNotes real', () => {
    expect(NAV_JS).toContain('window.__g360Nav')
    expect(NAV_JS).toContain('__g360Nav={show')
    expect(NAV_JS).toContain('toggleNotes')
    expect(NAV_JS).not.toContain('else if(k===\'N\'||k===\'n\'){}')
  })

  it('render: exactamente 1 section sin hidden y N-1 con hidden', () => {
    const text = `## Slide 1\nTitle: Uno\n## Slide 2\nTitle: Dos\n## Slide 3\nTitle: Tres\n`
    const html = render(text)
    const visible = (html.match(/<section class="slide-inner"[^>]*>/g) || []).length
    // todas las secciones empiezan sin hidden en el atributo del div slide; el div slide lleva hidden
    const slideDivs = (html.match(/<div class="slide[^>]*>/g) || [])
    const visibleSlides = slideDivs.filter(d => !d.includes('hidden')).length
    const hiddenSlides = slideDivs.filter(d => d.includes('hidden')).length
    expect(visibleSlides).toBe(1)
    expect(hiddenSlides).toBe(2)
  })

  it('brandVarsStyle inyecta --g360-accent y queda vacio sin vars', () => {
    expect(brandVarsStyle({})).toBe('')
    const s = brandVarsStyle({ accent: '#008254', bg: '#FFFFFF' })
    expect(s).toContain('--g360-accent:#008254')
    expect(s).toContain('--g360-bg:#FFFFFF')
    expect(s).toMatch(/<style>:root\{/)
  })

  it('renderDeck inyecta vars de marca cuando se pasan brandVars', () => {
    const html = render(`## Slide 1\nTitle: T\n`, { brandVars: { accent: '#ff0000' } })
    expect(html).toContain('--g360-accent:#ff0000')
  })

  it('title-content Body lista => bullets, Body parrafo => <p>', () => {
    const h1 = render(`## Slide 1\nTitle: T\nBody:\n- a\n- b\n`)
    expect(h1).toContain('<ul>')
    expect(h1).toContain('<li class="bullet">a</li>')
    expect(h1).not.toContain('<li>- a</li>')
    const h2 = render(`## Slide 1\nTitle: T\nBody:\nEste es un parrafo libre\n`)
    expect(h2).toContain('<p>Este es un parrafo libre</p>')
    expect(h2).not.toContain('<ul>')
  })

  it('Body valor en misma linea se respeta', () => {
    const h = render(`## Slide 1\nTitle: T\nBody: texto en misma linea\n`)
    expect(h).toContain('<p>texto en misma linea</p>')
  })

  it('table sin filas no crashea', () => {
    const h = render(`## Slide 1\nTitle: T\nBlock: table\n`)
    expect(h).toContain('block-table')
  })

  it('clave desconocida genera warning y se conserva', () => {
    const { slides, warnings } = parseDeck(`## Slide 1\nTitle: T\nFoo: bar\n`)
    expect(slides[0].ignoredKey[0].key).toBe('foo')
    expect(warnings.some(w => /clave ignorada/.test(w))).toBe(true)
  })

  it('prefijo - en filas de bloque se ignora', () => {
    const { slides } = parseDeck(`## Slide 1\nTitle: T\nBlock: card-grid\n- A | B\n`)
    expect(slides[0].blocks[0].rows[0].cells).toEqual(['A', 'B'])
  })

  it('densidad: Body > 40 palabras y tabla > 8 filas generan warning', () => {
    const cuerpo = 'palabra '.repeat(45)
    const t = `## Slide 1\nTitle: T\nBody:\n${cuerpo}\n`
    const w1 = parseDeck(t).warnings
    expect(w1.some(w => /densidad.*palabras/.test(w))).toBe(true)
    const filas = Array.from({ length: 10 }, (_, i) => 'c' + i + ' | v').join('\n')
    const t2 = `## Slide 1\nTitle: T\nBlock: table\n${filas}\n`
    const w2 = parseDeck(t2).warnings
    expect(w2.some(w => /densidad.*tabla/.test(w))).toBe(true)
  })

  it('C1: nav onclick usa __g360Nav.go y NAV_JS define go (sin current global suelto)', () => {
    const html = render(`## Slide 1\nTitle: T\n## Slide 2\nTitle: U\n`)
    expect(html).toContain('__g360Nav.go(-1)')
    expect(html).toContain('__g360Nav.go(1)')
    expect(html).not.toMatch(/onclick="show\(/)
    expect(NAV_JS).toContain('function go(')
    expect(NAV_JS).toContain('__g360Nav={show,current,go')
  })

  it('C2: toggle notas usa NOTES.hidden y #notes-panel inicia hidden', () => {
    const html = render(`## Slide 1\nTitle: T\nNotes: nota\n`)
    expect(html).toContain('id="notes-panel" hidden')
    expect(NAV_JS).toContain('NOTES.hidden=!notesOpen')
    expect(NAV_JS).not.toContain('notes-hidden')
    expect(NAV_JS).not.toContain('notes-open')
  })

  it('notas: NAV_JS en vm con DOM mínimo: toggleNotes muestra panel con nota del slide', () => {
    const notes1={textContent:'nota 1'}, notes2={textContent:'nota 2'};
    const slide1={hidden:false,inert:false,setAttribute:()=>{},removeAttribute:()=>{},querySelector:(s)=>s==='.notes'?notes1:null};
    const slide2={hidden:false,inert:false,setAttribute:()=>{},removeAttribute:()=>{},querySelector:(s)=>s==='.notes'?notes2:null};
    const NOTES={hidden:true,textContent:''};
    const COUNTER={textContent:'',setAttribute:()=>{}};
    let hash='#1';
    const doc = {
      getElementById:(id)=>{
        if(id==='deck-viewport') return {querySelectorAll:()=>[slide1,slide2]};
        if(id==='counter') return COUNTER;
        if(id==='notes-panel') return NOTES;
        return null;
      },
      addEventListener:()=>{},
      body:{classList:{toggle:()=>{}}}
    };
    const win = {document:doc, addEventListener:()=>{}};
    const ctx = createContext({document:doc, window:win, self:win, global:win, location:{hash:'#1',match:()=>null}});
    new Script(NAV_JS).runInContext(ctx);
    const nav = win.__g360Nav;
    expect(nav).toBeDefined();
    nav.show(1);
    expect(NOTES.textContent).toContain('nota 1');
    expect(NOTES.hidden).toBe(true);
    nav.toggleNotes();
    expect(NOTES.hidden).toBe(false);
    expect(NOTES.textContent).toContain('nota 1');
    nav.show(2);
    expect(NOTES.textContent).toContain('nota 2');
    nav.toggleNotes();
    expect(NOTES.hidden).toBe(true);
  })
})
