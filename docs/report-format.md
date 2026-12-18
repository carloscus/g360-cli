# Formato `g360 report` — CSV/JSON tabular a HTML vivo autocontenido (v1)

Especificación de `g360 report <input>`: convierte un archivo CSV (RFC-4180) o JSON tabular en **UN archivo HTML autocontenido**, interactivo en el cliente, offline (CSS y JS inline, payload JSON embebido, sin CDN, sin `fetch`, sin `eval`/`new Function`), con filtros automáticos, búsqueda, orden, paginación, export CSV cliente, impresión limitada y firma G360.

El HTML resultante es determinista: mismo input + mismas flags → HTML byte-identico (sin `Date.now`, `Math.random`, `performance.now`, `Intl`, `toLocaleString` ni rutas absolutas).

---

## 1. Qué es

`g360 report <input>` lee un CSV o JSON tabular y genera `<dir input>/<base>.report.html` (o `--out <ruta>` / `--out -` para stdout). El HTML embebe:

- CSS inline con tokens v2 (`--g360-*`), tema claro por defecto y oscuro con `prefers-color-scheme`.
- JS inline (`RPT_JS`) que renderiza, filtra, busca, ordena y pagina en cliente.
- Payload JSON en `<script type="application/json" id="g360-report-data">` con claves en orden fijo y `<`, `>`, `&`, U+2028, U+2029 escapados (`\uXXXX`).

No hay red, no hay CDN, no hay código evaluado en runtime. Los datos llegan al DOM solo mediante `textContent`/`createElement` (nunca `innerHTML` con datos).

---

## 2. Entradas soportadas

### CSV (RFC-4180)
- Delimitador automático (`csv` detecta `,` > `;` > tab parseando hasta 5 filas no vacías; elige el que da >1 columna con cardinalidad consistente; a igualdad, más columnas; empate → `,` > `;` > tab).
- `--delimiter` acepta `,`, `;` o `tab` (literal). Otro valor → exit 2.
- Comillas dobles con escape `""`, saltos de línea dentro de comillas, terminadores CRLF/LF/CR fuera de comillas, sin salto final obligatorio.
- BOM UTF-8 descartado. `--encoding utf8` (default) o `latin1`.
- Header = primera fila. Header vacío → `columna_<N>` (1-based). Duplicados exactos → `<nombre>_2`, `<nombre>_3` (el primero queda igual).
- Filas cortas se rellenan con `''` (aviso `irregular_rows`); filas largas ignoran celdas extra (aviso `irregular_rows`). Líneas en blanco intermedias: se ignoran.
- CSV sin filas de datos (vacío o solo header): error de datos → exit 1.

### JSON tabular
- Array de objetos, u objeto `{rows, columns?}`. Valores escalares; `null` o clave faltante → vacío. Anidado → error de datos (exit 1).

---

## 3. Tipado por columna (original preservado)

Cada celda conserva su texto original. El tipado afecta orden/KPIs/filtros; tabla y export CSV usan el original.

- Sin no vacíos → kind `empty`.
- `number`: todos los no vacíos cumplen `^-?(0|[1-9]\d*)(\.\d+)?$` (sin ceros a la izquierda: `00123` → texto) **o** coma decimal unánime `^-?\d+,\d{1,2}$` (se normaliza `,` a `.`). Entero con `|v| > MAX_SAFE_INTEGER` → columna texto + aviso `unsafe_number`.
- `date`: todos los no vacíos cumplen una de `YYYY-MM-DD`, `DD/MM/YYYY`, `DD-MM-YYYY`, `YYYY-MM-DDTHH:MM`, `YYYY-MM-DDTHH:MM:SS`; calendario real validado (mes 1-12, día del mes, bisiesto). `DD/MM` y `DD-MM` = día primero. Sort key `YYYYMMDD` (o `YYYYMMDDHHMMSS`).
- Mezcla (no cumple number/date completo, ≥2 tipos) → texto + aviso `mixed_column` (conteo).
- Celdas vacías en columna tipada: `''`; en orden van **siempre al final** (asc y desc). Empate por índice original (estable).

---

## 4. KPIs y filtros automáticos

- KPIs base: **Filas** (total) y **Columnas**.
- KPI por columna number: suma, promedio, min, max (excluye vacíos). `sum`/`avg` redondeados a 2 decimales (sin `-0`); `min`/`max` tal cual.
- Default: primeras 4 columnas number en orden original. `--kpi <col>` repetible **reemplaza** la selección (orden pedido). Col inexistente o no number → exit 1.
- Filtros auto (sin flag): columnas texto con 2 ≤ distintos ≤ 50 y distintos < no vacíos. Un `<select>` único (opción "Todos" + valores ordenados por codepoint asc). Los vacíos no son opción.
- `--filter` **no existe** en v1.
- Lógica: AND entre selects + búsqueda global (substring lowercase sobre originales, sin folding de acentos). Cambio de filtro/búsqueda/orden → página 1.

---

## 5. Orden, búsqueda y paginación

- `<th scope="col">` con `<button type="button">`. Click alterna asc/desc en esa columna (otra columna → asc). `aria-sort="ascending|descending|none"`.
- `--sort <col[:asc|desc]>` inicial (default asc). Col inexistente → exit 1; dir inválida → exit 2.
- Comparador: number numérico, date por sortKey, texto por codepoints (`<`/`>`, sin `localeCompare`). Vacíos siempre al final. Empate por índice original (estable, sin confiar en estabilidad de `Array.sort`).
- Búsqueda: input único; `searchText` precomputado por fila (join lowercase con `\u0000`).
- Paginación: `--page-size N` entero 5..200 (default 25; inválido → exit 2). Botones Primera/Anterior/Siguiente/Última (disabled si no aplica) + `Página X de Y`. Contador `aria-live="polite"`: `N filas (M filtradas de T)`. Render de página = solo page-size filas. Sin virtualización.

---

## 6. Salida, flags y exit codes

| Flag | Descripción | Default |
|------|-------------|---------|
| `<input>` | CSV/JSON tabular (obligatorio) | — |
| `--out <ruta\|->` | Ruta HTML de salida; `-` = stdout | `<dir>/<base>.report.html` |
| `--title <texto>` | Título del reporte | base sin extensión |
| `--kpi <col>` | Columna KPI numérica (repetible) | primeras 4 number |
| `--sort <col[:asc\|desc]>` | Orden inicial | null |
| `--page-size <N>` | Filas por página (5..200) | 25 |
| `--delimiter <,\|;\|tab>` | Delimitador CSV | detección automática |
| `--encoding <utf8\|latin1>` | Codificación de entrada | utf8 |
| `--strict` | Cualquier aviso → exit 1 | false |
| `--json` | Resumen JSON en stdout | false |
| `--dry-run` | Parsear y reportar sin escribir | false |

- Exit **0**: ok. Exit **1**: datos (CSV/JSON inválido, sin filas, columna de KPI/sort inexistente o KPI no numérica, JSON no tabular/anidado, `--strict` con ≥1 aviso). Exit **2**: uso, input inexistente/ilegible, límites, escritura.
- Errores a stderr `error: ...`; stdout vacío. Avisos a stderr `aviso: <code>: <detalle>` (nunca stdout). Catálogo cerrado: `irregular_rows`, `mixed_column`, `unsafe_number`.
- `--strict` con warnings: exit 1, stderr avisos+error, **no escribe HTML**, stdout vacío (incluso con `--json` o `--out -`).
- `--json`: stdout = un objeto JSON (orden fijo de claves) `{ok, title, rows, columns, pageSize, out, sort, kpis, filters, warnings, bytes}`. Si no es dry-run, escribe el archivo.
- `--dry-run`: no escribe; plan legible determinista (o JSON con `--json`). `--out` se ignora para escritura.
- `--out -`: stdout = HTML completo únicamente; avisos a stderr.
- Normal: una línea `reporte: <out> (N filas, M columnas)`.
- Mutex (exit 2): `--out -` + `--json`; `--out -` + `--dry-run`.

### Límites
- Filas ≤ 50.000; payload JSON embebido ≤ 8 MB UTF-8. Excedido → stderr con número real + sugerencia + exit 2; sin truncado.
- Impresión: `@media print` oculta toolbar/paginación/búsqueda. En `beforeprint` pobla `#print-table` (oculto en pantalla) con filas filtradas+ordenadas hasta tope 1000; si hay más, nota `Impresión limitada a 1000 filas de N; exporta CSV para el total`. `afterprint` limpia. Pantalla nunca renderiza más de page-size filas.

### Seguridad
- Payload JSON: claves en orden fijo; `<`, `>`, `&`, U+2028, U+2029 → `\uXXXX`.
- DOM: datos solo por `textContent`/`createElement`; `setAttribute` solo con valores controlados. Sin `eval`/`new Function`/`Function`/`fetch`/URLs externas.
- Export CSV cliente: RFC-4180 (separador `,`, comillas dobladas si contiene `,` `"` `\n` `\r`), sin BOM, CRLF. Nombre `<base>.csv` sanitizado a `[A-Za-z0-9._-]` (fallback `reporte`). Fórmula injection: solo celdas texto y headers que inician `= + - @` tab CR → prefijo `'`. Number/negativos intactos.

---

## 7. Determinismo y accesibilidad

- Sin `Date`, `Math.random`, `performance.now`, `Intl`, `toLocaleString`; HTML byte-identico entre corridas.
- Tokens v2 light/dark con contraste AA (≥4.5 texto, ≥3 UI) validado con `src/lib/color-contrast.js`.
- A11y básica: `lang="es"`, `<title>`, `<label for>` en buscador/selects, `<button type>` reales, `aria-live="polite"` contador, `aria-sort`, `:focus-visible` visible, `<caption>` en tabla.
- Responsive mobile-first: KPI grid auto-fit, toolbar wrap, tabla en contenedor `overflow-x: auto`; sin auto-shrink <13px.

---

## 8. No-objetivos v2

- XLSX directo (ruta documentada: `g360 ingest` → CSV).
- Manifiesto `.report.json`.
- Gráficos.
- Moneda/marca forzada.
- Virtualización.
- Folding de acentos.
- `--filter` CLI (filtros automáticos en v1).
- Range.

---

## 9. Referencia

- Comando: `g360 report <input> [--out <ruta|->] [--title <texto>] [--kpi <col>] [--sort <col[:asc|desc]>] [--page-size <N>] [--delimiter <,|;|tab>] [--encoding <utf8|latin1>] [--strict] [--json] [--dry-run]`
- Detalle de uso y flags: [`G360-CLI-SKILL.md`](./../G360-CLI-SKILL.md) (sección `g360 report`).
- Changelog: [`CHANGELOG.md`](./../CHANGELOG.md) (sección 2.6.0, `### Added`).
- Tests: `src/commands/report.test.js`, `src/lib/report-data.test.js`, `src/lib/report-html.test.js`.
