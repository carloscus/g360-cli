# Formato `.deck.md` — g360 slides (dialecto A, v1)

Especificación del DSL propio de `g360 slides <deck.md>`. Los decks del ecosistema
G360 **no usan Markdown genérico**; usan este DSL: frontmatter opcional,
separación `## Slide N`, pares `Clave: valor` (case-insensitive) y filas de
bloque con `|`. El Markdown estándar no es objetivo de v1.

El dialecto B de `outlook-extractor.deck.md` (`# Slide N - ...`, YAML anidado,
bullets `- Title:`) está **fuera de alcance v1**: si no hay ninguna línea
`## Slide N` => error de formato (exit 2) con hint de dialecto.

---

## 1. Frontmatter (opcional)

Bloque al inicio del archivo entre `---` ... `---`. Dentro solo pares
`clave: valor` (una línea; sin YAML anidado ni listas).

Claves reconocidas: `deck`, `title` (alias de `deck`), `subtitle`, `date`,
`author`, `theme`, `brand`, `audience`, `register`, `structure`, `motif`.
El resto se ignora **sin warning**. Si no hay frontmatter válido => warning y
valores por defecto.

```md
---
deck: Mi presentacion
theme: g360
date: 2026-12-18
audience: Equipo de producto
---
```

`date` solo se usa si existe (firma del pie de página; no se inyecta fecha de
generación para mantener determinismo).

---

## 2. Separación de slides

Una línea que matchee `^##\s+Slide\s+(\d+)\s*$` inicia un slide nuevo. El
número es solo una etiqueta; el orden real es de aparición y se reenumera
`1..N`. Duplicados o fuera de orden no son error.

- `---` fuera del frontmatter **no** separa slides.
- Líneas antes del primer `## Slide N` se ignoran.
- Si **no hay ninguna** línea `## Slide N` => error de formato (exit 2) con
  mensaje que muestra el patrón esperado y un ejemplo de 5 líneas (dialecto B).

---

## 3. Claves por slide (case-insensitive)

Todas tienen forma `Clave: valor`. El valor es todo lo que sigue al primer
`:`.

| Clave | Significado | Notas |
|-------|-------------|-------|
| `layout:` | `title \| statement \| title-content \| composed` | Otro valor => warning + fallback `title-content`. |
| `Canvas:` | `ink \| paper \| accent` | Default `paper`. Otro => warning + `paper`. |
| `Title:` | Texto del título (escapado HTML) | En `title`/`statement` puede faltar. |
| `Subtitle:` | Texto secundario (portada) | — |
| `Statement:` | Frase grande (layout `statement`) | — |
| `Body:` | Párrafo o lista de viñetas | Véase §4. |
| `Brief:` | Párrafo de prosa secundario | Nunca se descarta. |
| `Notes:` | Notas del orador | Panel oculto (toggle N), nunca al body imprimible salvo print. |
| `Block:` | Tipo de bloque | Véase §5; filas siguientes hasta la próxima clave. |
| `Image:` | `ruta\|alt text` | Alt opcional, relativa al directorio del deck. Véase §7. |

Si faltan `Title` y `Statement` (y no es `section`) => warning.
Clave desconocida => warning "clave ignorada" y se conserva como nota interna
del slide (nunca se pierde en silencio).

---

## 4. `Body:` — lista o párrafo libre

- Si la siguiente línea no vacía empieza con `- ` => lista de viñetas planas.
  Indentación 2/4 espacios = un nivel de anidamiento máximo.
- Si no => párrafo libre hasta la próxima clave reconocida.

```md
## Slide 1
Title: Lista
Body:
- Item uno
- Item dos
  - Subitem (un solo nivel)
```

---

## 5. `Block:` — tipos y filas

Soportados: `card-grid`, `process`, `stat-row`, `table`, `comparison`,
`icon-list`, `timeline`, `freeform`. Múltiples `Block:` por slide se
renderizan secuenciales. Tipo desconocido => `freeform` + warning.

### Filas de bloque

`celda1 | celda2 [| celda3]` (2 o 3 celdas; más => warning, se unen con
` / ` en la última). `\|` = pipe literal. Fila vacía se ignora. Fila de una
sola celda permitida.

- Prefijo `!` en la primera celda = celda marcada (clase `is-marked`, estilo
  de acento).
- Línea con solo la flecha hacia abajo `↓` (U+2193) o `->` = flecha vertical
  (bloque `process`).
- Prefijo `- ` al inicio de la fila se ignora.

Inline mínimo en celdas: `` `codigo` `` y **negrita**. Cualquier otro marcado
(links, HTML) se muestra literal (escapado). `<script>` en el deck sale como
texto visible.

### freeform

Lista literal monoespaciada dentro de un panel, con **un único warning por
deck**.

---

## 6. Layouts

| Layout | Qué renderiza |
|--------|---------------|
| `title` | Title + Subtitle + Brief + imagen opcional. |
| `statement` | Statement centrado (h1) + Brief centrado. |
| `title-content` | Title + Body (lista o párrafo) + Brief + bloques + imagen. |
| `section` | Title + Statement opcional (párrafo). |
| `two-column` | Title + dos columnas `Left:` / `Right:`. |
| `composed` | Title + bloques + Brief + imagen. |

Otro layout => warning + fallback `title-content`.

---

## 7. `Image:` — reglas

`Image: ruta|alt text` (alt opcional). La ruta se resuelve relativa al
**directorio del deck**.

- Contención realpath: rechaza rutas absolutas, `..` y symlinks que escapen
  del directorio del deck => warning + alt, no se embebe.
- MIME por **magic bytes** (no por extensión): `png`, `jpeg`, `gif`, `webp`.
  Otro MIME => warning + alt.
- **SVG no se embebe en v1** (riesgo XSS vector) => warning + alt.
- Límites: ≤ 2 MB por imagen (superado => warning + alt, no se embebe) y ≤
  6 MB total embebido (lo que exceda => warning + alt).
- `--no-inline-images` => `src` relativa (solo si la imagen estaba contenida).
- El texto de `alt` se escapa (evita XSS en atributos).

---

## 8. Inline (solo en celdas de bloque)

Soportado: `` `codigo` `` (monoespaciado) y **negrita**.
Cualquier otro marcado (links `[a](b)`, HTML `<b>`, etc.) se escapa y se
muestra como texto literal.

---

## 9. Warnings y `--strict`

Los warnings se acumulan y se listan (stderr o `<details>` en HTML). Política:
fallback literal + warning, no fatal, salvo:
- sin `## Slide N` => error de formato (exit 2),
- imagen insegura (fuera de contención) => warning + alt.

`--strict`: cualquier warning => exit 1.
`--dry-run`: parsea y reporta sin escribir.

---

## 10. Salida HTML (resumen)

- Un archivo UTF-8, `lang="es"`, `<title>` = Title / deck / nombre.
- CSS en `<style>`, JS en `<script>` sin `src`. CERO `http://`,
  `https://`, `//cdn`, `<script src>` externo, CDN, `eval`, `new Function`.
- Imágenes base64 inline por defecto (`data:image/<ext>;base64,...`).
- Tamaño objetivo < 400 KB sin imágenes. Fuentes: stack del sistema.
- Navegación: flechas izq/der, Space, PageUp/PageDown, Home/End, F
  (fullscreen), N (notas), ? (ayuda), 1-9 (salto), hash `#N` (deep-link +
  botón atrás), contador `N / M`. Sin swipe (recorte v1).
- Print/PDF: `@page size 297mm 167mm margin 0`; `break-after: page` por
  slide; nav/contador ocultos en print; notas visibles solo en pantalla.
- Responsive: desktop 16:9 (`aspect-ratio 16/9` + `max-width`), mobile apila
  con scroll; `clamp()` desde tokens.
- Dark/light: `prefers-color-scheme` invierte ink/paper; Canvas `ink` con
  contraste AA.
- Accesibilidad: `<section role="region" aria-label="Slide N de M">`, h1/h2
  reales, foco visible, `tabindex` en slides, contraste AA.
- Overflow: scroll interno (clase `is-overflow`); aviso de densidad (Body >
  40 palabras o tabla > 8 filas => warning).
- Marca/firma: footer `G360 - <deck>` (y ` - <date>` solo si el frontmatter
  trae `date`) + firma brand (salvo `--no-brand`).
- **Determinismo**: dos renders del mismo deck => strings idénticos; sin
  timestamps ni rutas absolutas en el HTML.

---

## 11. Ejemplo mínimo

```md
---
deck: Mi deck
theme: g360
---

## Slide 1
layout: title
Title: Portada
Subtitle: Subtitulo de la portada
Brief: Breve descripcion.

## Slide 2
layout: statement
Statement: Una sola frase grande, centrada.

## Slide 3
layout: title-content
Title: Contenido
Body:
- Item uno
- Item dos
Block: stat-row
42 | Numero importante
Image: assets/logo.png|Logo de la empresa
```

---

## 12. Ejemplo con dos columnas y bloque process

```md
## Slide 4
layout: two-column
Title: Dos columnas
Left:
- Columna izquierda item 1
Right:
- Columna derecha item 1

## Slide 5
layout: composed
Title: Proceso
Block: process
Paso 1 | Inicio
->
Paso 2 | Medio
Paso 3 | Fin
```

---

## 13. Referencia

- Comando: `g360 slides <deck.md> [--out <ruta>] [--title] [--theme] [--no-brand] [--no-inline-images] [--json] [--strict] [--dry-run]`
- Documentación de uso: `G360-CLI-SKILL.md` (sección `g360 slides`).
- Changelog: `CHANGELOG.md` (sección 2.6.0).
