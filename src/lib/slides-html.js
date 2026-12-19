/**
 * @file slides-html.js
 * Render puro de `.deck.md` a HTML autocontenido, responsive, offline.
 *
 * Entrada: salida de parseDeck() + opciones de marca/imagen.
 * Salida: string HTML completo (<!DOCTYPE html> ... </html>).
 *
 * Requisitos (espec + ENMIENDAS v1.1):
 *  - CSS inline (<style>), JS inline (<script> sin src), sin CDN, sin eval,
 *    sin new Function, sin <a href>, sin URLs http(s):// o // .
 *  - escText/escAttr en todo contenido del deck (incl. <title>, alt, aria-label).
 *  - Nav: hash #N 1-based reenumerado, hashchange, boton atras,
 *      teclado (flechas, Space, PageUp/Down, Home/End, F, N, ?, 1-9)
 *      solo si el foco no esta en input/textarea; sin swipe.
 *  - Slides inactivas: hidden + inert + aria-hidden.
 *  - Contador en aria-live="polite".
 *  - Print: @page 297mm 167mm margin 0; break-after: page + page-break-after:always
 *      por slide; nav/contador/notas ocultos en print; notas NO se imprimen.
 *  - prefers-color-scheme (ink/paper), prefers-reduced-motion (sin animacion),
 *      responsive 16:9 + mobile scroll, overflow scroll (is-overflow).
 *  - Determinista: sin Date, sin random, sin paths absolutos, salida LF UTF-8.
 */

export const CSS = `
:root{--g360-bg:#ffffff;--g360-surface:#f3f5f9;--g360-border:#e3e8f0;
--g360-text:#0f172a;--g360-textmuted:#64748b;--g360-accent:#10b981;
--g360-accentstrong:#047857;--g360-accentbright:#34d399;--g360-accentsoft:#ecfdf5;
--g360-onaccent:#ffffff;--g360-success:#15803d;--g360-warning:#b45309;
--g360-error:#dc2626;--g360-info:#0369a1;
--g360-font:system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;
--g360-fontmono:ui-monospace,SFMono-Regular,Consolas,monospace;
--g360-ratio:16/9;}
*,*:before,*:after{box-sizing:border-box}
html{scroll-behavior:smooth}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--g360-bg);color:var(--g360-text);
font-family:var(--g360-font);line-height:1.5;overflow:hidden}
#deck-viewport{position:relative;width:100vw;height:100vh;overflow:hidden;
background:var(--g360-bg)}
.slide{position:absolute;top:0;left:0;width:100%;height:100%;
display:flex;flex-direction:column;overflow:hidden;
transition:opacity .22s ease,transform .22s ease;
break-after:page;page-break-after:always}
@media (prefers-reduced-motion:reduce){.slide{transition:none}}
.slide[hidden]{display:none !important}
.slide[inert]{opacity:0;pointer-events:none}
.slide section.slide-inner{margin:auto;width:min(96vw,720px);height:min(90vh,405px);
max-width:100%;max-height:100%;overflow:auto;
position:relative;background:var(--g360-surface);border:1px solid var(--g360-border);
border-radius:8px;padding:24px;box-sizing:border-box}
@media (min-width:768px){
.slide section.slide-inner{width:min(92vw,1100px);height:min(88vh,619px);
padding:40px}}
.slide.is-overflow section.slide-inner{overflow:auto}
@media (prefers-color-scheme:dark){
:root{--g360-bg:#0b1220;--g360-surface:#151e2e;--g360-border:#2a3547;
--g360-text:#f0f4f8;--g360-textmuted:#94a3b8}
.slide section.slide-inner{background:var(--g360-surface)}}
h1,h2{margin:0 0 12px 0;line-height:1.25}
h1{font-size:clamp(1.5rem,5vw,2.25rem)}
h2{font-size:clamp(1.25rem,4vw,1.75rem)}
p{margin:0 0 10px 0}
ul,ol{margin:6px 0 10px 0;padding-left:22px}
li{margin:3px 0}
.mono{font-family:var(--g360-fontmono);font-size:0.9em;background:var(--g360-accentsoft);
border-radius:4px;padding:2px 6px;white-space:pre-wrap;word-break:break-word}
.card-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));
gap:12px}
.card{border:1px solid var(--g360-border);border-radius:8px;padding:12px;
background:var(--g360-bg)}
.card.is-marked{border-color:var(--g360-accent);box-shadow:0 0 0 2px var(--g360-accentsoft)}
.process{display:flex;flex-direction:column;gap:10px}
.process-step{display:flex;align-items:center;gap:10px;border:1px solid var(--g360-border);
border-radius:8px;padding:10px;background:var(--g360-bg)}
.process-arrow{color:var(--g360-textmuted);font-size:1.25rem;line-height:1}
.stat-row{display:flex;flex-wrap:wrap;gap:12px}
.stat{flex:1 1 140px;border:1px solid var(--g360-border);border-radius:8px;
padding:12px;background:var(--g360-bg);text-align:center}
.stat b{display:block;font-size:1.5rem;color:var(--g360-accent)}
table{width:100%;border-collapse:collapse;margin:6px 0}
th,td{border:1px solid var(--g360-border);padding:6px 10px;text-align:left;
font-size:0.95rem}
th{background:var(--g360-surface);color:var(--g360-text)}
tr.is-marked td{background:var(--g360-accentsoft);font-weight:600}
.comparison{display:flex;gap:12px}
.comp-side{flex:1;border:1px solid var(--g360-border);border-radius:8px;padding:14px;
background:var(--g360-bg)}
.comp-side.is-marked{border-color:var(--g360-accent)}
.comp-side h3{margin-top:0}
.icon-list{display:flex;flex-direction:column;gap:10px}
.icon-item{display:flex;align-items:center;gap:10px;border:1px solid var(--g360-border);
border-radius:8px;padding:10px;background:var(--g360-bg)}
.icon-item.is-marked{border-color:var(--g360-accent)}
.timeline{display:flex;flex-direction:column;gap:10px;padding-left:18px;
border-left:2px solid var(--g360-accent)}
.time-item{position:relative;padding:6px 0;background:transparent}
.time-item.is-marked{font-weight:600;color:var(--g360-accent)}
.freeform{font-family:var(--g360-fontmono);font-size:0.92rem;line-height:1.5;
white-space:pre-wrap;background:#f8fafc;border:1px dashed var(--g360-border);
border-radius:6px;padding:14px}
blockquote{margin:8px 0 8px 12px;padding:6px 12px;border-left:3px solid var(--g360-accent);
background:var(--g360-accentsoft);color:var(--g360-text)}
.notes{margin-top:14px;padding:10px;border:1px dashed var(--g360-border);
border-radius:6px;background:var(--g360-surface);font-size:0.9em;
color:var(--g360-textmuted)}
.wrap{white-space:pre-wrap;word-break:break-word}
.code{font-family:var(--g360-fontmono);font-size:0.9em}
img.slide-img{max-width:100%;height:auto;border-radius:6px;
border:1px solid var(--g360-border);display:block;margin:8px auto}
#nav{position:fixed;bottom:10px;left:50%;transform:translateX(-50%);
display:flex;align-items:center;gap:10px;background:rgba(255,255,255,0.9);
border:1px solid var(--g360-border);border-radius:999px;padding:6px 14px;
z-index:50;backdrop-filter:blur(6px)}
@media (prefers-color-scheme:dark){#nav{background:rgba(11,18,32,0.9)}}
#nav button{background:none;border:1px solid var(--g360-border);color:var(--g360-text);
border-radius:6px;padding:6px 12px;cursor:pointer;font-size:0.9rem}
#nav button:focus-visible{outline:2px solid var(--g360-accent)}
#nav button.disabled{opacity:.5;cursor:default}
#counter{font-size:0.9rem;padding:2px 8px;border-radius:999px;
background:var(--g360-surface);border:1px solid var(--g360-border)}
#brandbar{position:fixed;bottom:10px;right:10px;font-size:0.75rem;
color:var(--g360-textmuted);z-index:45;text-align:right}
#help{position:fixed;top:10px;right:10px;z-index:50}
#help button{background:var(--g360-accent);color:var(--g360-onaccent);
border:none;border-radius:6px;padding:8px 12px;cursor:pointer;font-size:0.9rem}
#help button:focus-visible{outline:2px solid var(--g360-accent)}
#helppanel{position:fixed;top:60px;right:10px;width:260px;background:var(--g360-surface);
border:1px solid var(--g360-border);border-radius:8px;padding:12px;
color:var(--g360-text);font-size:0.85rem;display:none;z-index:55}
#help:focus-within #helppanel,#help:hover #helppanel{display:block}
#notes-panel{position:fixed;bottom:50px;right:10px;width:260px;background:var(--g360-surface);
border:1px solid var(--g360-border);border-radius:8px;padding:12px;color:var(--g360-text);
font-size:0.85rem;z-index:55;overflow:auto;max-height:40vh}
.print-only{display:none}
@media print{
body{background:#ffffff !important;color:#000000 !important;overflow:auto}
#deck-viewport{position:static;height:auto;overflow:visible}
.slide,.slide[hidden]{position:relative;width:100%;height:auto;overflow:visible;display:block !important;
opacity:1 !important;pointer-events:auto;break-after:page;page-break-after:always}
.slide section.slide-inner{width:100%;height:auto;max-height:none;overflow:visible;
background:#ffffff !important;border:none;padding:0;margin:0}
#nav,#help,#brandbar,#helppanel,#notes-panel,.notes,.print-only{display:none !important}
.slide .notes{display:none !important}
@page{size:297mm 167mm;margin:0}
}
.slide-ink section.slide-inner{background:var(--g360-bg);color:var(--g360-text)}
.slide-paper section.slide-inner{background:var(--g360-surface)}
.slide-accent section.slide-inner{background:var(--g360-accent);color:var(--g360-onaccent)}
[aria-hidden="true"]{visibility:hidden}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;
overflow:hidden;clip:rect(0,0,0,0);border:0}
`

export const NAV_JS = `
(function(){
const VIEWPORT=document.getElementById('deck-viewport');
const SLIDES=VIEWPORT?VIEWPORT.querySelectorAll('.slide'):[];
const COUNTER=document.getElementById('counter');
const NOTES=document.getElementById('notes-panel');
let current=1;
let notesOpen=false;
function show(n){
  if(!SLIDES.length) return;
  n=Math.max(1,Math.min(SLIDES.length,n));
  current=n;
  SLIDES.forEach((s,i)=>{
    const active=(i+1===n);
    s.hidden=!active;
    s.inert=!active;
    s.setAttribute('aria-hidden',String(!active));
    if(active){s.removeAttribute('hidden');s.removeAttribute('inert');s.removeAttribute('aria-hidden');}
  });
  location.hash='#'+n;
  if(COUNTER){COUNTER.textContent=n+' / '+SLIDES.length;COUNTER.setAttribute('aria-live','polite');}
  if(NOTES){const nt=SLIDES[n-1]&&SLIDES[n-1].querySelector?SLIDES[n-1].querySelector('.notes'):null;NOTES.textContent=nt&&nt.textContent?nt.textContent:'Sin notas';}
}
function go(delta){show(current+delta);}
function jump(n){show(parseInt(n,10)||1);}
function toggleNotes(){
  notesOpen=!notesOpen;
  if(NOTES){NOTES.hidden=!notesOpen;}
}
function toggleHelp(){
  const hp=document.getElementById('helppanel');
  if(hp){hp.hidden=!hp.hidden;}
}
window.__g360Nav={show,current,go,jump,toggleNotes,toggleHelp,SLIDES:SLIDES.length};
window.addEventListener('DOMContentLoaded',()=>{
  show(1);
  if(location.hash){const m=location.hash.match(/#(\d+)/);if(m)jump(parseInt(m[1],10));}
  window.addEventListener('hashchange',()=>{
    const m=location.hash.match(/#(\d+)/);if(m)jump(parseInt(m[1],10));
  });
  document.addEventListener('keydown',(e)=>{
    const tag=(e.target&&e.target.tagName||'').toLowerCase();
    if(tag==='input'||tag==='textarea'||e.target.isContentEditable) return;
    const k=e.key;
    if(k==='ArrowLeft'||k==='ArrowUp'){e.preventDefault();go(-1)}
    else if(k==='ArrowRight'||k==='ArrowDown'){e.preventDefault();go(1)}
    else if(k===' '){e.preventDefault();go(1)}
    else if(k==='PageUp'){e.preventDefault();go(-1)}
    else if(k==='PageDown'){e.preventDefault();go(1)}
    else if(k==='Home'){e.preventDefault();jump(1)}
    else if(k==='End'){e.preventDefault();jump(SLIDES.length)}
    else if(k==='F'||k==='f'){if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen()}
    else if(k==='N'||k==='n'){e.preventDefault();toggleNotes()}
    else if(k==='?'||k==='/'){e.preventDefault();toggleHelp()}
    else if(/^[1-9]$/.test(k)){jump(parseInt(k,10))}
  });
});
})();
`

export function escText(s){
  return String(s===''?s:s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;')
}
export function escAttr(s){
  return escText(String(s))
}

/** Roles de buildThemeVars -> nombres de variable CSS --g360-*. */
const VAR_ROLES = {
  bg:'--g360-bg',surface:'--g360-surface',border:'--g360-border',text:'--g360-text',
  textMuted:'--g360-textmuted',accent:'--g360-accent',accentStrong:'--g360-accentstrong',
  accentBright:'--g360-accentbright',accentSoft:'--g360-accentsoft',onAccent:'--g360-onaccent',
  success:'--g360-success',warning:'--g360-warning',error:'--g360-error',info:'--g360-info',
};

/** Bloque <style>:root{--g360-*:...}</style> con las vars resueltas (vacío si no hay). */
export function brandVarsStyle(brandVars){
  const pairs=[];
  for(const [key,val] of Object.entries(brandVars||{})){
    const v=VAR_ROLES[key];
    if(v && val) pairs.push(v+':'+escAttr(String(val)));
  }
  if(!pairs.length) return '';
  return '<style>:root{'+pairs.join(';')+';}</style>';
}

function slideClass(layout){
  return 'layout-'+escAttr(layout)
}
function inlineImageMarkup(img, inlineImages){
  if(!img) return ''
  const alt=escAttr(img.alt||'')
  if(inlineImages && img.dataUri){
    return '<img class="slide-img" src="'+escAttr(img.dataUri)+'" alt="'+alt+'">'
  }
  if(img.src){
    return '<img class="slide-img" src="'+escAttr(img.src)+'" alt="'+alt+'">'
  }
  return '<div class="slide-img" style="background:var(--g360-accentsoft);color:var(--g360-accentstrong);border:1px dashed var(--g360-accent);width:120px;height:80px;display:flex;align-items:center;justify-content:center;font-size:0.8rem">'+alt+'</div>'
}

function bulletsMarkup(items){
  if(!items||!items.length) return ''
  let html='<ul>'
  for(const it of items){
    const lvl=it.level>0?' level-'+it.level:''
    html+='<li class="bullet'+lvl+'">'+escText(it.text)+'</li>'
  }
  html+='</ul>'
  return html
}

/** Parsea texto con viñetas `- ` en [{text, level}] (mirror del parser de deck). */
function parseBullets(text){
  const items=[]
  for(const line of String(text).split('\n')){
    if(!/^-\s/.test(line)) continue
    const content=line.replace(/^-\s/,'')
    const m=line.match(/^( {2,4})-\s/)
    const level=m?1:0
    items.push({text:content,level})
  }
  return items
}

function rowsMarkup(rows, blockType){
  let html=''
  for(const row of rows){
    const marked=row.isMarked?' is-marked':''
    const cells=row.cells.map(function(c){
      const text=escText(c)
      // markdown minimo inline: `codigo` y **negrita**
      const t=text.replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>')
      return '<div class="cell">'+t+'</div>'
    }).join('')
    let arrow=''
    if(row.isArrow){arrow='<div class="arrow">&#8595;</div>'}
    html+='<div class="row'+marked+'">'+arrow+cells+'</div>'
  }
  return html
}

function blockMarkup(block, warnings){
  const t=block.type
  let html='<div class="block block-'+escAttr(t)+'">'
  if(t==='card-grid'){
    html+='<div class="card-grid">'+rowsMarkup(block.rows)+'</div>'
  }else if(t==='process'){
    let seq=''
    for(const row of block.rows){
      if(row.isArrow){seq+='<div class="process-arrow">&#8595;</div>'}
      else{seq+='<div class="process-step">'+rowsMarkup([row],'process')+'</div>'}
    }
    html+='<div class="process">'+seq+'</div>'
  }else if(t==='stat-row'){
    html+='<div class="stat-row">'+block.rows.map(function(row){
      return '<div class="stat'+(row.isMarked?' is-marked':'')+'">'+rowsMarkup([row],'stat-row')+'</div>'
    }).join('')+'</div>'
  }else if(t==='table'){
    if(!block.rows||!block.rows.length){
      html+='<table><thead><tr></tr></thead><tbody></tbody></table>'
    }else{
      html+='<table><thead><tr>'+block.rows[0].cells.map(function(c){return '<th>'+escText(c)+'</th>'}).join('')+'</tr></thead><tbody>'
      for(let ri=1;ri<block.rows.length;ri++){
        html+='<tr'+(block.rows[ri].isMarked?' class="is-marked"':'')+'>'+block.rows[ri].cells.map(function(c){return '<td>'+escText(c)+'</td>'}).join('')+'</tr>'
      }
      html+='</tbody></table>'
    }
  }else if(t==='comparison'){
    html+='<div class="comparison">'+block.rows.map(function(row){
      return '<div class="comp-side'+(row.isMarked?' is-marked':'')+'">'+rowsMarkup([row],'comparison')+'</div>'
    }).join('')+'</div>'
  }else if(t==='icon-list'){
    html+='<div class="icon-list">'+block.rows.map(function(row){
      return '<div class="icon-item'+(row.isMarked?' is-marked':'')+'">'+rowsMarkup([row],'icon-list')+'</div>'
    }).join('')+'</div>'
  }else if(t==='timeline'){
    html+='<div class="timeline">'+block.rows.map(function(row){
      return '<div class="time-item'+(row.isMarked?' is-marked':'')+'">'+rowsMarkup([row],'timeline')+'</div>'
    }).join('')+'</div>'
  }else{ // freeform
    const lines=block.rows.map(function(r){return r.cells.join(' | ')}).join('\n')
    html+='<div class="freeform">'+escText(lines)+'</div>'
  }
  html+='</div>'
  return html
}

function layoutMarkup(s, images, inlineImages, brand, warnings){
  const L=s.layout
  let inner=''
  const title=s.title?'<h1>'+escText(s.title)+'</h1>':''
  const subtitle=s.subtitle?'<h2>'+escText(s.subtitle)+'</h2>':''
  if(L==='title'){
    inner=title+subtitle+(s.brief?'<p>'+escText(s.brief)+'</p>':'')
    if(s.image) inner+=inlineImageMarkup(s.image,inlineImages)
  }else if(L==='statement'){
    inner=(s.statement?'<h1 style="text-align:center">'+escText(s.statement)+'</h1>':'')+(s.brief?'<p style="text-align:center">'+escText(s.brief)+'</p>':'')
  }else if(L==='title-content'){
    const bodyHtml = s.bodyItems&&s.bodyItems.length
      ? bulletsMarkup(s.bodyItems)
      : (s.body?'<p>'+escText(s.body)+'</p>':'')
    inner=title+bodyHtml+(s.brief?'<p>'+escText(s.brief)+'</p>':'')
    for(const b of s.blocks) inner+=blockMarkup(b,warnings)
    if(s.image) inner+=inlineImageMarkup(s.image,inlineImages)
  }else if(L==='section'){
    inner=title+(s.statement?'<p>'+escText(s.statement)+'</p>':'')
  }else if(L==='two-column'){
    const left=s.leftColumn||''
    const right=s.rightColumn||''
    const renderCol=(c)=>{
      if(!c) return ''
      if(/^-\s/.test(c)){
        const items=parseBullets(c)
        return items.length?bulletsMarkup(items):'<p>'+escText(c)+'</p>'
      }
      return '<p>'+escText(c)+'</p>'
    }
    inner='<div class="two-col">'+title+renderCol(left)+renderCol(right)+'</div>'
  }else{ // composed
    inner=title
    for(const b of s.blocks) inner+=blockMarkup(b,warnings)
    if(s.image) inner+=inlineImageMarkup(s.image,inlineImages)
    if(s.brief) inner+='<blockquote>'+escText(s.brief)+'</blockquote>'
  }
  const notes=s.notes?'<div class="notes">'+escText(s.notes)+'</div>':''
  return '<section class="slide-inner '+slideClass(L)+'" tabindex="0">'+inner+notes+'</section>'
}

export function renderDeck(ast, options={}){
  const {slides, meta}=ast
  const {theme='g360', brandVars={}, titleOverride='', inlineImages=true,
         noBrand=false, warnings=[]}=options
  const docTitle=titleOverride||meta.deck||meta.title||'Diapositiva'
  const total=slides.length
  let html=''
  for(const s of slides){
    const isFirst = s.n === 1
    const hideAttr = isFirst ? '' : ' hidden inert aria-hidden="true"'
    html+='<div class="slide slide-'+s.canvas+'" id="slide-'+s.n+'"'+hideAttr+'>'+layoutMarkup(s,[],inlineImages,brandVars,warnings)+'</div>'
  }
  const datePart = meta.date?' \u2013 '+escText(meta.date):''
  const brandLine=noBrand?'':('<div id="brandbar">G360 \u2013 '+escText(docTitle)+datePart+'</div>')
  const brandStyle = noBrand?'':brandVarsStyle(brandVars)
  return '<!DOCTYPE html>\n<html lang="es">\n<head>\n<meta charset="utf-8">\n<title>'+escAttr(docTitle)+'</title>\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<style>'+CSS+'</style>'+brandStyle+'\n</head>\n<body>\n<div id="deck-viewport">'+html+'</div>\n<div id="nav">\n<button onclick="__g360Nav.go(-1)">&#9664;</button>\n<button onclick="__g360Nav.go(1)">&#9654;</button>\n<span id="counter">1 / '+total+'</span>\n<button onclick="__g360Nav.show(1)">Inicio</button>\n<button onclick="__g360Nav.show('+total+')">Fin</button>\n</div>\n'+brandLine+'\n<div id="help"><button>?</button><div id="helppanel">Teclas: flechas / Space / PageUp-Down / Home-End / F pantalla completa / N notas / ? ayuda / 1-9 salto</div></div>\n<div id="notes-panel" hidden></div>\n<script>'+NAV_JS+'</script>\n</body>\n</html>\n'
}

export default {renderDeck,CSS,NAV_JS,escText,escAttr}
