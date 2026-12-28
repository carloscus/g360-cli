# g360-cli — Comandos

Referencia de comandos de `g360-cli` movida desde `README.md`. Para el formato de reportes y presentaciones, ver los enlaces al final.

## Comandos

### `g360 init`

Inicializa un nuevo proyecto G360.

```bash
g360 init <nombre> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-t, --template <tipo>` | Tipo de plantilla (default: auto segun skill) | `auto` |
| `-s, --skill <skill>` | Skill a usar | `corporativo-movil` |
| `-d, --dir <ruta>` | Directorio destino | `.` |
| `--dry-run` | Previsualizar sin crear | `false` |
| `--force` | Sobrescribir existente | `false` |
| `--brand` | Aplicar marca G360 (logo, colores, firma) después de init | `false` |

**Ejemplos:**

```bash
# Proyecto Lit para cliente móvil
g360 init mi-proyecto --template lit-web --skill corporativo-movil

# Proyecto Solid para herramienta propia
g360 init mi-herramienta --template solid-web --skill moderno-movil

# Proyecto SvelteKit minimalista
g360 init mi-script --template svelte-web --skill minimalista

# Crear proyecto con marca G360 aplicada automáticamente
g360 init mi-proyecto --brand
```

---

### `g360 set-skill`

Cambia el skill del proyecto actual.

```bash
g360 set-skill <skill> [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--verbose` | Mostrar detalles |
| `--force` | Sobrescribir skill existente |

**Ejemplos:**

```bash
# Cambiar a skill corporativo para PC
g360 set-skill corporativo

# Cambiar a skill moderno para móvil
g360 set-skill moderno-movil

# Ver detalles del skill
g360 set-skill corporativo-g360 --verbose
```

---

### `g360 tokens`

Emite los **design tokens** del proyecto en el formato de cada stack. Es la
puente entre la fuente de diseño y el código: las plantillas ya no llevan la
paleta escrita a mano, la reciben de acá.

```bash
g360 tokens [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--skill <name>` | Skill a aplicar (por defecto, el del `skill.json`) |
| `--accent <familia>` | Familia de acento a aplicar |
| `--dry-run` | Previsualizar sin escribir |
| `--verbose` | Mostrar todos los tokens |

**Destinos por stack:**

| Stack | Archivo generado |
|-------|------------------|
| Web (React, Svelte, Solid, Lit, PWA) | `src/styles/g360-tokens.css` |
| Tailwind v4 (CSS-first) | `src/styles/g360-tokens.tailwind.css` (bloque `@theme`) |
| Python (Flet, CustomTkinter) | `src/core/g360_tokens.py` |
| Go | `internal/theme/tokens.go` |
| Rust / Tauri | `src-tauri/src/theme.rs` |

**Roles emitidos** (idénticos en todos los stacks, para que los componentes
sean simétricos):

```text
bg · surface · surfaceAlt · overlay · border · borderStrong
text · textMuted · textInverse
accent · accentStrong · accentBright · accentSoft · accentHover · onAccent
success · warning · error · info
glass · blur · radius · radiusSm
font · fontMono · fontSize · spaceXs..spaceXl
```

En CSS se emiten como `--g360-*` (más los alias `--g360-muted` y
`--g360-rounded` que ya usaban las plantillas y proyectos existentes).

**Temas con `light-dark()`**: cada rol se declara dos veces —el valor oscuro
como fallback y `light-dark(oscuro, claro)`— así funciona en navegadores sin
`light-dark()` y el toggle real es `color-scheme`:

```css
:root { color-scheme: dark light; }   /* sigue al sistema */
html[data-theme="light"] { color-scheme: light; }   /* toggle de la app */
```

**Tailwind**: con v4 (CSS-first) se emite además el bloque `@theme`, que
expone los tokens como utilidades (`bg-g360-accent`, `text-g360-muted`,
`border-g360-border`). En v3 el tema sigue en `tailwind.config.js` y la CLI lo
avisa.

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--skill <name>` | Skill a aplicar (por defecto, el del `skill.json`) |
| `--accent <familia>` | Familia de acento a aplicar |
| `--wire-css` | Conectar el token file con las hojas de estilo del proyecto |
| `--dry-run` | Previsualizar sin escribir |
| `--verbose` | Mostrar todos los tokens |

`--wire-css` es quirúrgico: de cada bloque `:root` retira **solo** las
variables de paleta (las propias de la app se conservan), agrega el `@import`
al principio del archivo (CSS exige que los imports precedan a las reglas) y
elimina el bloque de modo claro únicamente si define paleta. No toca
artefactos de build ni la galería `g360/`.

**Ejemplos:**

```bash
g360 tokens
g360 tokens ./mi-proyecto --skill react-web
g360 tokens --accent cyan --dry-run
```

`g360 set-skill` y `g360 set-accent` reemiten los tokens automáticamente: la
familia de acento llega a los estilos, no solo al `skill.json`.

---

### `g360 contracts`

Descubre, valida, chequea y scaffolea **contratos de datos G360** (JSON Schema /
AJV, offline, read-only). Los contratos viven en `contracts/<id>.json` del
repo y se valida el envelope con `src/schemas/contract.schema.json`.

Soporta dos versiones del envelope: `1.0.0` (v1, productor + muestras) y
`1.1.0` (contrato de campo proveedor→consumidor, Q-026a). Detalle del modelo
de campo: [`docs/field-contracts.md`](docs/field-contracts.md).

```bash
g360 contracts check [path] [--strict] [--json] [--ecosystem <root>]
g360 contracts list  [path] [--json]
g360 contracts validate <archivo.json> --contract <id> [path] [--json]
g360 contracts init  <id> [path] [--force] [--dry-run]
g360 contracts index [path] [--ecosystem <root>] [--dry-run] [--force] [--json]
```

**Acciones:**

| Acción | Descripción |
|--------|-------------|
| `check` | Gate de validación: parse, meta-schema, compilación AJV, contención de rutas, muestras, drift de versión, IDs duplicados. Exit 0 ok / 1 hallazgos de gate / 2 error de herramienta. `--strict` además falla con hallazgos importantes. `--ecosystem <root>` valida todos los contratos del ecosistema bajo `<root>/projects` (o `<root>` si no existe `projects`), agregando `repo` a hallazgos y contratos, y verificando `usage-index.json` de consumidores (existencia, validez, staleness y `BINDING_NO_USAGE`). |
| `list` | Lista contratos descubiertos (id, versión, productores, consumidores, estado). |
| `validate` | Valida un dato JSON contra un contrato en memoria. **Soporta solo contratos v1.0.0**: aplicado a un contrato 1.1.0 devuelve error claro `FIELD_CONTRACT_VALIDATE_UNSUPPORTED` (exit 2). Exit 0 válido / 1 inválido / 2 error. |
| `init` | Scaffolea `contracts/<id>.json` (envelope v1.0.0). Exit 2 si ya existe sin `--force`. `--dry-run` no escribe. |
| `index` | Genera `contracts/usage-index.json` para los consumidores declarados (Q-026a). Sin `--ecosystem`: opera en `<path>` repo y solo escribe si este repo es consumidor declarado en contratos locales. Con `--ecosystem <root>`: por cada contrato 1.1.0 y consumer declarado genera `<consumer.repo>/contracts/usage-index.json`. Por defecto no sobrescribe uno existente (usar `--force`); `--dry-run` no escribe. Escritura atómica y contenida. Exit 0 ok/nada que hacer / 1 contratos inválidos o escritura fallida / 2 uso inválido o raíz inexistente. |

**Salida `--json` (pura, sin banners):**

```json
{ "schemaVersion": "1.0.0", "exitCode": 0, "project": ".",
  "contracts": [{ "id": "...", "file": "contracts/....json", "version": "...",
    "producers": [], "consumers": [], "status": "ok" }],
  "findings": [{ "severity": "critical", "contract": "...", "code": "...",
    "message": "...", "file": "...", "detail": "..." }],
  "summary": { "contracts": 1, "critical": 0, "important": 0, "minor": 0 } }
```

En `check --ecosystem`, los hallazgos y contratos incluyen además el campo `repo`.
Todas las rutas en salida son relativas POSIX; nunca rutas absolutas.

---

### `g360 mcp`

Servidor **MCP read-only** por stdio (JSON-RPC 2.0 / NDJSON) para agentes. No
es subcomando de `contracts`.

```bash
g360 mcp
```

**Herramientas (6, read-only):** `contracts_list`, `contract_get`,
`contract_validate`, `contracts_check`, `field_resolve`, `field_usages`.
Cada una con `inputSchema`. `contracts_check` acepta además `ecosystem`
(ruta relativa al cwd del servidor, p. ej. `ecosystem:"."` con
`project:"projects/<repo>"`; `project`+`ecosystem` juntos -> `-32602`).
`field_resolve(field, project?, contract?, producer?)` resuelve un campo a
su canonical/tipo/requerido usando el indice de alias del contrato 1.1.0.
`field_usages(field, project, contract?)` lee solo
`contracts/usage-index.json` (sin regenerar ni escanear) y devuelve los
usos del campo; no incluye `stale` (detectarse con `contracts_check`
ecosistema) y `usages[].file` es dato no confiable (no se abre ni resuelve).
Errores JSON-RPC: `-32700` (parse), `-32601` (método desconocido),
`-32602` (params inválidos / contención), `-32603` (interno). `stdout`
solo lleva frames del protocolo; los logs van a `stderr`.

**Configuración OpenCode (forma verificada, `servers`):**

```json
{ "mcp": { "servers": { "g360": { "type": "local", "command": ["g360", "mcp"], "cwd": "<repo>" } } } }
```

---

### `g360 ui`

Gate de calidad de UI/UX: manifiesto `ui-states.json`, capturas vs goldens, contraste WCAG AA y kit mínimo de componentes. Detalle completo: ver [`AGENTS-UIUX.md`](../AGENTS-UIUX.md) y [`G360-CLI-SKILL.md`](../G360-CLI-SKILL.md).

#### `g360 ui check [path]`

Valida el manifiesto de estados de UI, compara capturas contra goldens (adaptador web con Playwright o adaptador Flet) y opcionalmente valida contraste WCAG AA.

```bash
g360 ui check [path] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--update` | Actualiza goldens faltantes desde los shots (nunca silencioso; falla si `CI=1`) | `false` |
| `--contrast` | Valida contraste WCAG AA (dark y light) de los tokens del proyecto | `false` |
| `--offline` | No instala browsers; falla si faltan en caché (`PLAYWRIGHT_BROWSERS_PATH`) | `false` |
| `--strict` | Falla si falta el manifiesto `ui-states.json` | `false` |
| `--json` | Salida en JSON | `false` |

**Exit codes:** `0` OK / `1` falla de gate (diff, contraste, estado sin captura, o `--strict` sin manifiesto) / `2` error de herramienta (falta adaptador/browser/app, PNG no soportado).

**Ejemplos:**

```bash
# Gate completo (shots + contraste)
g360 ui check --contrast

# Sin instalar browsers (CI offline)
g360 ui check --offline --contrast

# Establecer baseline de goldens (revisar diff en el PR)
g360 ui check --update

# Salida JSON para CI
g360 ui check --json --strict
```

#### `g360 ui init [path]`

Copia versionada del kit mínimo (web o flet) al proyecto, exige tokens v2, escribe `ui.json` y `design-lint.allow`.

```bash
g360 ui init [path] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--adapter <web\|flet>` | Forzar adaptador (por defecto se detecta) | detectado |
| `--force` | Sobrescribir archivos del kit y `ui.json` existentes | `false` |
| `--dry-run` | Previsualizar sin escribir archivos | `false` |
| `--json` | Salida en JSON | `false` |

**Exit codes:** `0` OK / `2` error (directorio no encontrado, tokens v2 ausentes, conflicto).

**Ejemplos:**

```bash
# Inicializar kit web detectado automáticamente
g360 ui init

# Inicializar kit Flet
g360 ui init --adapter flet

# Previsualizar sin escribir
g360 ui init --dry-run
```

#### `g360 ui update [path]`

Compara copias instaladas del kit vs el kit actual y aplica los cambios tras un diff explícito.

```bash
g360 ui update [path] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--dry-run` | Previsualizar cambios sin escribir archivos | `false` |
| `--json` | Salida en JSON | `false` |

**Ejemplos:**

```bash
# Ver qué cambiaría sin aplicar
g360 ui update --dry-run

# Aplicar cambios del kit
g360 ui update
```

---

### `g360 convert`

Convierte un proyecto existente a identidad G360.

```bash
g360 convert [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-s, --skill <skill>` | Skill a aplicar | `corporativo-movil` |
| `--dry-run` | Previsualizar sin aplicar | `false` |
| `--restructure` | Reestructurar archivos | `false` |
| `--force` | Forzar cambios peligrosos | `false` |
| `--backup` | Crear backup antes | `false` |

**Ejemplos:**

```bash
# Preview de cambios
g360 convert . --dry-run

# Convertir proyecto existente
g360 convert ./mi-proyecto --skill corporativo

# Con backup automático
g360 convert . --skill moderno --backup

# Forzar cambios peligrosos
g360 convert . --skill corporativo-movil --force
```

---

### `g360 signature`

Instala el componente de firma oficial G360 en proyectos web o Flet.

**Origen del asset:** los archivos se sincronizan del repo `g360-signature`
(v1.2.0) a `src/assets/signature/` (index.js, g360_flet/g360_signature.py,
g360_flet/__init__.py + manifest.json con sha256). El gate
`node scripts/validate-assets` verifica que existan y que los hashes coincidan;
para actualizar: `node scripts/sync-signature-assets.mjs --source
<ruta-del-repo-g360-signature> [--check]`.

```bash
g360 signature install [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-p, --path <ruta>` | Ruta al proyecto (contiene index.html) | `.` |
| `--force` | Reinstalar si ya existe / sobrescribir | `false` |
| `--mode <modo>` | `powered` o `own` | `powered` |
| `--version <ver>` | Atributo version del componente | (ninguno) |
| `--position <pos>` | Posicion web (bottom-right, bottom-left, bottom-center, footer-right, footer-left) o flet (sidebar, footer, fixed-bottom, header) | `bottom-right` |
| `--interactive` | Elegir modo y posicion por consola | `false` |

**Convencion web:**

- Si el proyecto tiene carpeta `public/`: se copia solo el asset local a
  `public/g360-signature.js` y se inserta
  `<script type="module" src="/g360-signature.js"></script>` (offline-first,
  sin `g360-signature/` ni carpeta flet).
- Si no hay `public/`: se copia `src/assets/signature/` a `g360-signature/`
  e inserta `<script src="g360-signature/index.js"></script>`.
- El componente `<g360-signature mode="..." version="..." style="...">` se
  inserta antes de `</body>` con la posicion elegida.

**Flet:**

- Copia `g360_flet/g360_signature.py` a `src/core/components/g360_signature.py`
  (Flet >= 1.0), crea `__init__.py` y agrega import + llamada en `src/main.py`.

**Ejemplos:**

```bash
# Web con public/ (convencion actual)
g360 signature install --path ./mi-proyecto

# Web legacy (sin public/)
g360 signature install --path ./mi-proyecto --position bottom-left

# Flet (pyproject.toml con flet)
g360 signature install --path ./mi-app-flet --position footer --mode own --version 1.0

# Forzar reinstalacion
g360 signature install --force
```

---

### `g360 bring`

Trae assets G360 al proyecto actual.

```bash
g360 bring [asset] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `-p, --path <ruta>` | Ruta destino |
| `--dry-run` | Previsualizar |
| `--force` | Sobrescribir |

**Ejemplos:**

```bash
# Traer todos los assets
g360 bring

# Traer solo componentes
g360 bring components

# Traer solo skills
g360 bring skills

# Traer engine específico
g360 bring engine/g360-skill-audit

# Traer ingestion module ERP a proyecto Flet existente
g360 bring ingestion

# Instalar integracion IA (OpenCode + Kilo Code)
g360 bring harness
g360 bring harness/opencode   # solo OpenCode (.opencode/)
g360 bring harness/kilocode   # solo Kilo Code (.kilo/ + legacy .kilocode/)
```

### `g360 bring harness`

Instala los archivos de integracion con harnesses de IA en el proyecto actual.

```bash
g360 bring harness [opciones]
```

**Scopes:** `harness` (todo), `harness/opencode`, `harness/kilocode`

**Archivos instalados:**

| Destino | Contenido |
|---------|-----------|
| `src/assets/harness/opencode/skills/g360-design/SKILL.md` | Skill orquestador de diseño (politica Less is More + tokens dinamicos) |
| `src/assets/harness/opencode/commands/g360-review.md` | Slash command de revision UI |
| `src/assets/harness/opencode/commands/g360-ship.md` | Slash command del pipeline completo |
| `.kilo/rules/g360-*.md` | Rules de politica + naming (Kilo Code) |
| `.kilo/commands/g360-*.md` | Workflows de revision y ship |
| `.kilocode/rules/` | Copia legacy para compatibilidad |
| `kilo.jsonc` | `instructions` (merge, no sobrescribe) |
| `AGENTS.md` | Guia agnostica (solo si no existe) |

### `g360 bring ingestion`

Instala el módulo de normalización de datos ERP en proyectos Flet.

```bash
g360 bring ingestion [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `-p, --path <ruta>` | Ruta al proyecto |
| `--dry-run` | Previsualizar |
| `--force` | Sobrescribir archivos existentes |

**Archivos instalados:**
- `src/core/ingestion.py` — Normalización de datos (estabilizar_excel_crudo)
- `src/ui/ingestion_panel.py` — Panel Flet para carga de archivos

**Importación (auto-detects pip â†’ local):**
```python
# Si g360-core está instalado via pip â†’ from g360_core.ingestion import ...
# Si no â†’ from core.ingestion import ...
from ui.ingestion_panel import IngestionPanel
```

El paquete pip acompañante `g360-core` se publica en PyPI:
```bash
pip install g360-core
```



### `g360 list`

Lista assets disponibles.

```bash
g360 list [tipo] [opciones]
```

**Tipos:**

| Tipo | Descripción |
|------|-------------|
| `templates` | Lista de plantillas |
| `components` | Lista de componentes |
| `skills` | Lista de skills |
| `ingestion` | Módulo de ingesta ERP |
| `all` | Todo (por defecto) |

**Ejemplos:**

```bash
# Listar todo
g360 list

# Solo plantillas
g360 list templates

# Solo componentes
g360 list components

# Salida JSON
g360 list --json
```

---

### `g360 memory`

Gestiona el **vault de memoria compartida como producto**: un directorio de notas en Markdown (una por decisión, bug, postmortem, riesgo o nota) con frontmatter YAML validable y un `INDEX.md` derivado que las indexa todas. El vault es el producto de memoria: lo genera y lo mantiene el equipo, no el asistente.

```bash
g360 memory <subcomando> [vault] [opciones]
```

**Subcomandos:**

| Subcomando | Qué hace |
|---|---|
| `init [vault]` | Crea `notas/` y `INDEX.md` vacío en el vault |
| `new <titulo>` | Crea una nota con frontmatter y la registra en INDEX |
| `validate [vault]` | Valida frontmatter y concordancia con INDEX |
| `export [vault] --out <archivo>` | Exporta notas a JSON |
| `import <archivo> [vault]` | Importa notas desde JSON (usa `--dry-run` para prever) |
| `sync [vault]` | Regenera `INDEX.md` desde las notas existentes |

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--tipo <tipo>` | Tipo de nota: bug, decision, postmortem, seguridad, nota | `nota` |
| `--estado <estado>` | Estado: abierto, resuelto, riesgo-identificado, desplegado-pendiente-de-push, pendiente-de-push | `abierto` |
| `--resumen <texto>` | Resumen de la nota (para `new`) | `` |
| `--autor <nombre>` | Autor de la nota | `agente` |
| `--archivo <ruta>` | Archivo JSON de origen/destino (para `import`/`export`) | `` |
| `--out <ruta>` | Archivo de salida para `export` | `memoria-export.json` |
| `--dry-run` | Previsualizar sin escribir archivos | `false` |
| `--force` | Sobrescribir / importar aunque exista id duplicado | `false` |

**Ruta del vault** (se resuelve en este orden):

1. Argumento `[vault]` del comando.
2. Variable de entorno `G360_MEMORIA_VAULT`.
3. Default: `<cwd>/.memoria` (directorio oculto dentro del proyecto actual).

**Ejemplos:**

```bash
# Inicializar vault en <cwd>/.memoria
g360 memory init

# Crear una nota de decisión
g360 memory new "Decisión de arquitectura" --tipo decision --estado abierto --resumen "Usar Flet para el escritorio"

# Validar todas las notas del vault
g360 memory validate

# Exportar notas a JSON
g360 memory export --out memoria-backup.json

# Importar notas (previsualizar sin escribir)
g360 memory import memoria-backup.json --dry-run

# Vault explícito
g360 memory init C:\proyectos\mi-repo\.memoria
g360 memory validate C:\proyectos\mi-repo\.memoria
```

Cada nota tiene frontmatter obligatorio (`id` UUID v4, `updated_at`, `titulo`, `resumen`) y `tipo`/`estado` con vocabulario controlado (ver `src/schemas/memoria-schema.json`). El `INDEX.md` es derivado: nunca se edita a mano; se regenera con `g360 memory sync`.

Todos los subcomandos aceptan `--dry-run` para previsualizar sin escribir.

---

### `g360 present`

Imprime el árbol de estructura del proyecto y, si existe, su `g360-manifest.json` (nombre, plantilla, versión). **No genera presentaciones.** Para presentaciones usar `g360 slides` (HTML desde `.deck.md`) o `g360 pptx` (PowerPoint).

```bash
g360 present [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--depth <n>` | Profundidad máxima | `3` |

**Ejemplo:**

```bash
g360 present
g360 present ./mi-proyecto --depth 2
```

---

### `g360 audit`

Audita el proyecto para compliance G360 **y autosuficiencia**: que el repo pueda
compilar, ejecutarse y probarse sin el asistente y sin red.

```bash
g360 audit [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--verbose` | Salida detallada |
| `--no-autonomy` | Omitir los checks de autosuficiencia |
| `--ecosystem` | Auditar todos los repos bajo `<ruta>/projects` y mostrar un resumen |
| `--agents` | Verificar integridad de los prompts de agentes instalados (ver abajo) |
| `--context` | Incluir `context_manifest` en la salida JSON |
| `--mode <modo>` | Modo de gate: `informativo` (default) o `bloqueante` |

**Verificación de integridad de agentes (`--agents`):**

```bash
g360 audit --agents
# → verifica que los prompts de agentes no fueron alterados
# → requiere `g360 setup --platform all` (crea ~/.agents/.manifest.json)
```

Compara los hashes SHA-256 guardados en `~/.agents/.manifest.json` contra
los archivos instalados (`~/.agents/`, `~/.config/opencode/`, `~/.config/kilo/`).
Si un prompt cambió desde el setup, lista las rutas y falla; si el cambio es
intencional, regenerá el manifest con `g360 setup --platform all`.

**Checks de autosuficiencia:**

| Check | Falla | Aviso |
|-------|-------|-------|
| `AGENTS.md` | No existe | — |
| Comando de verificación | No se declara en `AGENTS.md` | Solo está en el README |
| `README.md` | No existe | — |
| Lockfile | — | Declara dependencias sin lockfile |
| `.env.example` | — | El código lee variables de entorno sin documentar |
| Tests honestos | — | Hay `skip` / `xfail` / `todo` en archivos de test |

**Check de stack (`g360 audit`):**

El check `stack` verifica que el proyecto use el toolkit correcto para su stack declarado, citando `stacks.json` y `project-types.json`:

- `desktop-flet`: detecta imports de `customtkinter`/`ctkinter` (mezcla de toolkits) y la versión de Flet declarada en `pyproject.toml`/`requirements.txt` contra el target del catálogo (Flet 1.1.4).
- Los hallazgos se emiten como `warning` y **no cambian el código de salida** (exit code); son informativos por defecto.

Criterio: `git clone <repo>` + un comando â‡’ la app levanta y los tests pasan,
sin red y sin intervención humana.

**Ejemplo:**

```bash
g360 audit
g360 audit ./mi-proyecto --verbose
g360 audit --ecosystem C:\ruta\G360-ecosystem
```

**Salida en modo ecosistema:**

```text
Proyecto                     STACK   AGENTS  VERIF   README  LOCK    ENV     TESTS   Estado
-------------------------------------------------------------------------------------------
g360-price-audit             node    âœ“       âœ“       âœ“       âœ“       âœ“       âœ“       ok
g360-ventas-pulse            python  âœ—       !       âœ“       âœ“       âœ“       âœ“       fail
```

### `g360 appdata audit`

Auditoría **read-only absoluta** de los datos de aplicación (appdata) de las apps G360
bajo `%APPDATA%\G360\<app>` y `%LOCALAPPDATA%\G360\<app>` (Windows), más la entrada
sintética `g360/global-tooling`. No escribe, no borra, no rota, no toca red. Solo `lstat`/`readdir`.

```bash
g360 appdata audit [--json] [--root <sandbox>]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--json` | Salida JSON pura en stdout (un solo documento) | `false` |
| `--root <sandbox>` | Directorio raíz sandbox para pruebas (no toca rutas reales `%APPDATA%`/`%LOCALAPPDATA%`) | — |

**Qué inventaría:**

- Cada directorio inmediato bajo `<G360>` (roaming = `config`; local = `state`/`cache`/`logs`/`tmp`/`data`) es una app `g360/<app>` con vendor `g360`.
- Para cada app informa `estado` (`ok` / `hallazgos` / `error`, precedencia error > hallazgos > ok), `tamanoBytes`, `ultimoUso`, `roles` (config/state/cache/logs/tmp/data + global-tooling) y `hallazgos`.
- Siempre presente la entrada sintética `g360/global-tooling` (kind `global-tooling`) con sus 4 raíces allowlist (`.agents`, `.g360`, `.config/opencode`, `.config/kilo`) y el finding `NOMBRE_RESERVADO` (estado `hallazgos`) si el directorio físico `G360\global-tooling` existe (roaming o local).
- `raices.inventariadas`: `{existe, ruta}` por raíz real (`config` = APPDATA, `localAppData` = LOCALAPPDATA); raíz ausente → `existe: false`, sin finding.
- Directorio con nombre inválido/reservado → app `estado:"error"` + finding (`NOMBRE_INVALIDO`/`NOMBRE_RESERVADO`), sin crashear.

**Salida `--json` (esquema resumido):**

```json
{
  "schemaVersion": 1,
  "comando": "appdata audit",
  "generadoEn": "ISO",
  "estado": "ok|hallazgos|error",
  "objetivo": "<--root o ruta real>",
  "raices": { "config": "...", "localAppData": "...", "home": "...", "inventariadas": { "config": {...}, "localAppData": {...}, "home": {...} } },
  "apps": [{ "id": "g360/<app>", "vendor": "g360", "app": "...", "kind": "...", "roots": {...}, "estado": "...", "tamanoBytes": n, "ultimoUso": "ISO|null", "roles": {...}, "hallazgos": [...] }],
  "resumen": { "apps": n, "ok": n, "conHallazgos": n, "conError": n, "erroresRaiz": n, "hallazgos": n, "bytes": n, "roles": {...} },
  "findings": [{ "codigo", "severidad", "mensaje", "ruta", "rol", "tamanoBytes", "edadDias", "app" }],
  "error": null | { "codigo": "RAIZ_NO_DISPONIBLE|CUARENTENA_ILEGIBLE", "mensaje": "..." }
}
```
El error global (`RAIZ_NO_DISPONIBLE`) se publica también como finding top-level con `app: null` cuando una raíz existe pero no se puede leer. La cuarentena se audita sin borrar: `CUARENTENA_EXPIRADA` (dir `<ts>/<app>` con mtime > 30 días, severidad warn, `rol:'cuarentena'`) y `CUARENTENA_ILEGIBLE` (base o nivel de timestamp ilegible, severidad error) aparecen como findings top-level; si hay `CUARENTENA_ILEGIBLE` sin error de raíz, `error` = `{codigo:'CUARENTENA_ILEGIBLE', mensaje}` y la salida humana muestra el detalle. Precedencia de `estado`: error > hallazgos > ok. No se siguen symlinks/junctions en `_quarantine`.

**Exit codes:** `0` sin hallazgos / `1` con hallazgos / `2` error (el error gana a los hallazgos).

**Salida humana:** tabla de apps con estado, bytes, último uso y roles; luego resumen y, si aplica, error global.

**Diferencia con `g360 audit`:** `g360 audit` audita el repositorio para compliance G360 y autosuficiencia (AGENTS.md, README, lockfile, tests honestos...). `g360 appdata audit` audita únicamente los **datos de aplicación** de las apps G360 bajo `%APPDATA%`/`%LOCALAPPDATA%` (o un `--root` sandbox), nunca el repo ni git. Detalle del contrato de higiene: ver [`docs/data-hygiene.md`](data-hygiene.md).

**Ejemplos:**

```bash
# Auditar datos de apps reales (read-only)
g360 appdata audit

# Salida JSON pura
g360 appdata audit --json

# Auditar contra un sandbox sin tocar rutas reales
g360 appdata audit --root ./sandbox --json
---

### `g360 uninstall`

Desinstala una app G360 tipo Revo con manifiesto y cuarentena. Dry-run por defecto (solo lectura); `--apply` mueve entradas y manifiesto a cuarentena.

```bash
g360 uninstall <app> [--apply] [--json] [--root <sandbox>] [--config keep|remove]
```

**Uso:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `<app>` | Nombre de la app a desinstalar (slug válido; `global-tooling` rechazado) | — |
| `--apply` | Ejecutar el movimiento a cuarentena (sin este flag es dry-run) | `false` |
| `--json` | Salida JSON pura en stdout (un solo documento) | `false` |
| `--root <sandbox>` | Directorio raíz sandbox para pruebas (no toca rutas reales) | — |
| `--config <keep\|remove>` | Autorizar eliminación de config: `keep` (default) o `remove` | `keep` |

**Qué hace:**

- Lee y valida el manifiesto estricto `%LOCALAPPDATA%\G360\<app>\install-manifest.json` (sandbox: `<root>/local-appdata/G360/<app>/install-manifest.json`) con `lstat` + `openSync`/`fstatSync` (sin escribir): `schemaVersion 1`, `app` case-insensitive, `vendor` opcional exacto `'g360'`, `entries` 1..1000 con `{path, role, action, required?}`. `lstat` previo rechaza manifiesto symlink/junction.
- Planifica cada entrada: acción efectiva (ver tabla) y estado `planificado` / `conservado` / `ausente`.
- En dry-run es 100% lectura (`lstat`/`readFile`/`readdir`): nada se mueve ni se crea cuarentena.
- Con `--apply`, mueve entradas planificadas y el manifiesto a `<base>\G360\_quarantine\<YYYYMMDDTHHmmssSSSZ>\<app>\...` solo con `rename` (mismo volumen, sin copiar+borrar, sin `rm`/`unlink`). Reserva exclusiva `<ts>` con sufijos `-1..-1024`. TTL 30 días, sin auto-purga.

**Acciones efectivas / hallazgos:**

| Rol | Acción pedida | `--config` | Efectiva | Hallazgo |
|-----|---------------|------------|----------|----------|
| `data` | remove / ask | cualquiera | **keep** (siempre) | `DATA_PROTEGIDA` |
| `config` | ask | keep | keep | `CONSERVADA_POR_DEFECTO` |
| `config` | remove | keep | keep | `CONFIG_NO_AUTORIZADA` |
| `config` | remove | remove | remove | — |
| no-config | remove | — | remove | — |
| cualquier | keep | — | keep | — |

`data` es protector: `data remove/ask → SIEMPRE keep + DATA_PROTEGIDA`. `global-tooling` es nombre reservado (rechazado, exit 2).

**Salida `--json` (resumido):**

```json
{
  "schemaVersion": 1,
  "comando": "uninstall",
  "modo": "dry-run|apply",
  "app": "<app>",
  "root": "<sandbox|null>",
  "estado": "ok|hallazgos|error",
  "acciones": [{ "path", "origen", "role", "accionSolicitada", "accion", "resultado", "destino", "motivo", "hallazgos" }],
  "manifiesto": { "origen", "destino", "resultado" },
  "cuarentena": { "base", "destino", "reservada", "reservadoEn", "ttlDias": 30, "autoBorrado": false },
  "resumen": { "planificados", "movidos", "conservados", "ausentes", "errores" },
  "hallazgos": [{ "codigo", "severidad", "mensaje", "ruta", "rol" }],
  "errores": [{ "codigo", "mensaje", "ruta", "rol" }],
  "error": null | { "codigo", "mensaje", "ruta" }
}
```

`manifiesto.resultado` ∈ `planificado` | `movido` | `conservado` | `conservado-parcial` | `sin-manifiesto` | `error`. En dry-run `acciones` trae `destino` indicativo (no reservado) y `resultado` planificado/conservado/ausente por entrada.

**Estados y códigos de salida:**

- `ok`: sin hallazgos ni errores. Exit 0.
- `hallazgos`: hay hallazgos de nivel advertencia (p. ej. `DATA_PROTEGIDA`, `CONFIG_NO_AUTORIZADA`) pero no hay error de movimiento. Exit 1.
- `error`: hay algún error de dominio o de movimiento. `estado === 'error'` o `resumen.errores > 0` ⇒ `ok: false`. Exit 1 si el error es parcial (algún ítem no se movió) y el resto prosigue; exit 2 si es error global de dominio (`NOMBRE_INVALIDO`, `NOMBRE_RESERVADO`, `MANIFIESTO_INVALIDO`, `MANIFIESTO_AUSENTE`, `RUTA_INVALIDA`, `SIMBOLICO_RECHAZADO`, `DESTINO_INVALIDO`) o `CUARANTENA_NO_DISPONIBLE`.

**Fallo de reserva / preflight (ADV-003):** si no se puede reservar la carpeta de cuarentena (raiz LOCALAPPDATA no disponible, camino simbólico/junction, destino inválido, o fallo al crear la carpeta de app en cuarentena), se aborta sin mover nada: `estado='error'`, cada acción `resultado='error'`, `resumen.planificados=0`, `resumen.errores === errores.length`, `manifiesto.origen` no nulo, `manifiesto.resultado='conservado'`, `cuarentena.reservada=false`, y `error`/`errores[]` poblado con el código real. La librería (`aplicarUninstall`) devuelve `resultado` real (no `null`) y el comando lo usa; `errores[]` en la salida JSON se normaliza a `{codigo, mensaje, ruta, rol}`. Exit 2 (`CUARANTENA_NO_DISPONIBLE` cuando la causa es EXDEV/raiz no disponible).

**EXDEV en movimiento (ADV-007):** si un `rename` falla con `EXDEV` (cruce de volúmenes), se intenta una sola vez, sin retry ni copia; ese ítem queda con `resultado='error'` y código `CUARENTENA_NO_DISPONIBLE`, y se consolida el error global `CUARANTENA_NO_DISPONIBLE` (exit 2). Si el manifiesto falla con EXDEV, el error global es `CUARENTENA_NO_DISPONIBLE` y el manifiesto se conserva en origen. El preflight compara el `dev` de la raíz de rol de cada entrada planificada (p. ej. config en roaming) contra el `dev` de la base de cuarentena (o su ancestro existente): si difieren ⇒ `CUARANTENA_NO_DISPONIBLE` sin movimientos. No hay reintento automático de cuarentena.

**TOCTOU / revalidación:** antes de cada `rename` se revalida contención, tipo e identidad del origen; un origen que deja de ser seguro se marca como ítem con error y no se mueve. Las rutas relativas se rechazan si son absolutas (`path.isAbsolute`, p. ej. otra unidad) además de `..`. Antes de mover el manifiesto se revalidan sus componentes y el propio archivo (symlink/junction ⇒ `SIMBOLICO_RECHAZADO`; ausente ⇒ `MANIFIESTO_NO_MOVIDO`, sin moverlo).

**Reintento / 1ª vs 2ª ejecución:**

- Si existe cuarentena previa de la app y manifiesto ausente ⇒ no-op `sin-manifiesto`, exit 0.
- 1ª ejecución sin cuarentena y manifiesto ausente ⇒ `MANIFIESTO_AUSENTE`, exit 2.
- Si se borra la cuarentena residual, vuelve a 1ª ejecución.

**Seguridad:** allowlist de roles, rechaza symlink/junction en origen (exit 2, sin writes), revalidación de tipo/identidad/contención antes de cada `rename`, destino inválido aborta el resto de la corrida. TOCTOU residual documentado. `_quarantine` excluido del discovery de `g360 appdata audit`.

**Ejemplos (sandbox):**

```bash
# Dry-run default: solo planifica, no mueve nada
g360 uninstall mi-app --root ./sandbox

# Dry-run JSON
g360 uninstall mi-app --root ./sandbox --json --config keep

# Apply: mueve a cuarentena (solo config autorizada con --config remove)
g360 uninstall mi-app --root ./sandbox --apply --json --config remove
```

---

### `g360 guardian`

Ejecuta el write-gate del agente guardian (auditor de contexto). Evalúa y
registra la aplicación de reglas guardian. Cuando se pasa `--aplicado`,
persiste el write-gate en `.g360/guardian/writes.json` (sidecar de filesystem
real). `--aprobado-por` es requerido cuando `--aplicado` se pasa.

```bash
g360 guardian [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--mode <modo>` | Modo de gate: `informativo` o `bloqueante` | `informativo` |
| `--json` | Salida resultado como JSON | `false` |
| `--context` | Incluir `context_manifest` en la salida | `false` |
| `--aprobado-por <nombre>` | Quién aprobó la aplicación (requerido con --aplicado) | — |
| `--aplicado` | Marca la regla como aplicada y persiste el sidecar | `false` |
| `--artefacto-destino <ruta>` | Ruta del artefacto destino | — |
| `--destino-raiz <ruta>` | Raíz para validar contención del artefacto | — |
| `--aprobado-en <iso>` | Timestamp ISO de aprobación (inyectable) | ahora |
| `--generado-en <iso>` | Timestamp de generación (inyectable) | ahora |

**Exit codes:** `0` (informativo) / `1` (bloqueante con fallo).

**Ejemplos:**

```bash
# Modo informativo (default), salida de texto y persiste el sidecar
g360 guardian --aprobado-por ana --aplicado

# Salida JSON con contexto y persiste el sidecar
g360 guardian --json --context --aprobado-por ana --aplicado

# Modo bloqueante (exit code 1 si hay regla critica fallando)
g360 guardian --mode bloqueante --aprobado-por ana --aplicado
```

La documentación versionada del guardian/write-gate vive en
`src/assets/harness/shared/GUARDIAN.md` e se instala con
`g360 setup` en `~/.agents/GUARDIAN.md`.

---

### `g360 push-api`

Disponible desde `g360-cli` **2.5.0**. Publica commits de una rama local (excepto `main`) vía GitHub REST API cuando
`git push` está bloqueado. **Dry-run por defecto**: nada se escribe en el
remoto a menos que se pase `--apply`.

```bash
g360 push-api [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-d, --dir <ruta>` | Repo git local | `.` |
| `--repo <owner/name>` | Slug remoto (default: parsear `remote origin`) | — |
| `--branch <rama>` | Rama local a publicar (default: rama actual / HEAD) | — |
| `--base <rama>` | Rama base a comparar | `main` |
| `--apply` | Ejecuta la publicación; sin este flag es dry-run | `false` |
| `--pr` | Crear PR tras publicar | `true` |
| `--no-pr` | No crear PR | — |
| `--pr-title <texto>` | Título del PR (default: asunto del último commit) | — |
| `--pr-body <texto>` | Cuerpo del PR (default: resumen determinista de commits del rango) | — |
| `--ff` | Permitir fast-forward de una rama remota existente | `false` |
| `--ff-main` | Avanza main remoto por fast-forward al head publicado (requiere `--base main`; omite PR) | `false` |
| `--allow-main` | Permite publicar explícitamente la rama local `main` | `false` |
| `--verify <comando>` | Comando de verificación del repo; debe pasar antes de publicar | — |
| `--no-verify` | Omitir verificación (requiere `--reason`; se advierte) | `false` |
| `--reason <texto>` | Motivo obligatorio cuando se usa `--no-verify` | — |
| `--merge [metodo]` | Mergea el PR server-side tras publicar y verificar (merge|squash|rebase; default `merge`). En dry-run solo planifica y muestra intención; `--apply` ejecuta el merge. PR activo (no `--no-pr`), `--base main`. Excluido con `--ff-main`, `--allow-main`, `--branch main`. | — |
| `--audit-file <ruta>` | Ruta del audit JSONL; default `~/.g360/logs/push-api-audit.jsonl` | — |
| `--json` | Salida JSON (plan o resultado) | `false` |

**Exit codes:** `0` ok (incl. dry-run, nada que hacer, PR ya existente) / `1` cualquier fallo, incluido error de uso (commander no usa `2`).

**Ejemplos:**

```bash
# Dry-run default: solo planifica, no escribe nada remoto
g360 push-api

# Publicar rama actual (requiere --apply)
g360 push-api --apply

# Con verificación previa y PR
g360 push-api --apply --verify "npm test"

# Sin PR y sin verificación (no recomendado; --reason es obligatorio con --no-verify)
g360 push-api --apply --no-pr --no-verify --reason "publicación aprobada para Q-023"

# Fast-forward sobre rama remota existente
g360 push-api --apply --ff

# Avanzar main remoto por fast-forward tras publicar la rama (omite PR)
g360 push-api --apply --no-pr --verify "npm test" --ff-main

# Publicar main directamente (explícito e intencional) y avanzar main por ff
g360 push-api --apply --allow-main --ff --verify "npm test"

# Salida JSON del plan
g360 push-api --json
```

**Notas de seguridad:**

- **Bloqueo duro de `main`/`master`**: nunca se publica sobre `main` ni `master` salvo que se pase explícitamente `--allow-main` (solo habilita `main`; `master` sigue prohibido).
- **Nunca force**: la actualización de ref es no forzada (`force: false` con el SHA esperado); ante `422` se aborta y se relee el estado remoto.
- **Assert de SHA**: se afirma que el árbol del commit iguala el contenido commiteado (sin cambios sin commitear) antes de publicar.
- **PR opcional**: se publica la rama + PR; el merge y el deploy siguen el flujo normal. Con `--no-pr` se omite el PR.
- **Token solo vía `gh`**: las credenciales salen del keyring de `gh` o de una variable de entorno; nunca del repo, de argv, de logs ni del chat. El token nunca se imprime (`redactToken`).

**Audit (`--apply`):**
- Se escribe exactamente una línea JSONL por ejecución con `--apply` (solo si pasó el gate de `--no-verify`/`--reason`).
- Default: `~/.g360/logs/push-api-audit.jsonl`. Con `--audit-file <ruta>` se sobrescribe; las rutas relativas se resuelven contra el cwd del proceso (no contra `--dir`).
- Campos: `ts`, `actor`, `repo`, `branch`, `base`, `remotePrevSha`, `sha`, `commits`, `verifyCmd`, `verifyResult`, `ff`, `ffMain`, `noVerify`, `noVerifyReason`, `pr`, `mode`, `outcome`, `error`, `merge`. `ffMain` se popula solo tras `--ff-main` OK (`{ from, to }`); `null` en caso contrario. `merge` se popula solo tras `--merge` OK (`{ method, pr, sha }` donde `sha` es el SHA del merge, no el head de la rama); `null` en caso contrario.
- Si falla la escritura del audit, se avisa por stderr y el resultado de la publicación no cambia.
- Dry-run y error de uso (`--no-verify` sin `--reason`) NO escriben audit.

**Reconcile / verify-remote:**
- El tracking ref de la base se iguala al remoto antes de publicar (reconcile); el aviso se emite como evidencia (stderr con `--json`, stdout sin él).
- El plan JSON (`--json`) incluye el campo aditivo `reconciled: { changed, remoteBaseSha }` solo bajo `--apply` (`null` en dry-run).
- Tras publicar se verifica la ref remota (`verify-remote`) y se iguala el tracking ref local.

**Reintentos de llamadas a `gh`:**
- Las llamadas `GET` y las `POST` a `repos/{owner}/{repo}/git/{blobs,trees,commits}` se reintentan hasta 3 intentos (2 reintentos) con backoff+jitter (base 250 ms, factor 2, jitter [0.5, 1.5]) ante HTTP 429/5xx y errores de red (timeout, reset, DNS, etc.).
- Nunca se reintentan: `POST` a `git/refs`, `PATCH` (cualquier endpoint), `POST` a `pulls`, ni cualquier otra mutación; tampoco se reintentan 4xx (incl. 422).
- `gh api` no expone headers, por lo no se usa `Retry-After`.

**--ff-main / --allow-main:**

- `--ff-main` avanza `refs/heads/main` remoto por fast-forward al head publicado tras publicar y verificar la rama. Solo es válido con `--base main` (y `--apply`). Corre tras `publish()` + `verify-remote` + `updateBranchTrackingRef`, por eso la rama ya quedó publicada cuando se ejecuta. Usa `force: false` (solo exige fast-forward; no es atómico con el GET previo: la API no tiene CAS, por lo que hay un pre-check GET + PATCH separados; ante cualquier error del PATCH se relee `main` una vez y se aborta sin reintentar; `409`/`422` = non-FF o branch protection, `403`/`422` = protección de rama, red = 1 intento sin backoff). Solo actualiza el tracking local `refs/remotes/origin/main` (la rama `main` local queda atrás). Omite el PR.
- `--allow-main` permite publicar explícitamente la rama local `main`. No habilita `master` (sigue prohibido), no implica `--ff`, y omite el PR. Con `--allow-main --ff` el PATCH de `main` va por el camino `ff` de `publish()` (solo `force:false`, sin relectura dedicada).
- `--pr` junto a `--ff-main` se ignora: se omite el PR (`--ff-main` tiene prioridad).
- Campo de audit `ffMain`: se popula solo tras `fastForwardMain` OK con `{ from, to }`; queda `null` si falla ff-main o si el flag está off.
- JSON (`--json`): el plan incluye los campos aditivos `ffMain` (null si flag off o plan vacío; `{from, to}` si flag on y no vacío) y `allowMain` (booleano). Stdout sigue emitiendo un solo documento JSON.

**--merge (Q-024b): merge server-side del PR.**

| Punto | Detalle |
|-------|---------|
| Flag | `--merge [metodo]` donde `metodo ∈ {merge, squash, rebase}`; `--merge` sin valor = `merge`. |
| Default | `merge`. Opt-in: sin el flag no hay merge. |
| Requisitos | PR activo (no `--no-pr`), `--base main`. Método válido: `merge|squash|rebase` (otro valor aborta por precondición sin API). En dry-run solo planifica y muestra intención; `--apply` ejecuta el merge. Excluido con `--ff-main`, `--allow-main`, `--branch main`. |
| Exclusiones | `--merge y --ff-main`: ambos mueven main. `--merge y --allow-main` / `--branch main`: publicación directa de main no tiene PR. `--merge requiere --base main`: verificación y tracking solo soportan main. También se rechaza si la rama efectiva (sin `--branch`, vía `symbolic-ref`) es `main` o `master`. |
| Ejecución | Tras publicar y verificar la rama, `ensurePr` crea/usa el PR y se ejecuta exactamente **un** `PUT repos/{slug}/pulls/{n}/merge` con body `{ sha: <headSha>, merge_method: <metodo> }`. Sin `force`, sin `bypass`, sin `commit_title`, sin `message`. No se reintenta el PUT. |
| Errores | 405: se leen check-runs del head (`GET repos/{slug}/commits/{sha}/check-runs?per_page=100`) y se reportan por nombre/estado/conclusión (o "Sin check-runs reportados." / "No se pudieron leer los check-runs: ..."). Luego: `Merge abortado (405): GitHub no permite mergear el PR #<n> (checks pendientes, protección de rama, o el método <m> no está habilitado en la rama base). No se reintentó el PUT.` 409: `Merge abortado (409): conflicto o el head del PR #<n> cambió (esperado <sha7>). No se reintentó el PUT.` 404: `Merge abortado (404): el PR #<n> no se encontró o no es accesible. No se reintentó el PUT.` Otros: `Merge falló para el PR #<n>: <detalle>. No se reintentó el PUT.` Respuesta sin `merged=true` o SHA no 40 hex: `Respuesta inválida al mergear el PR #<n>: se esperaba merged=true y un SHA de 40 caracteres. El merge pudo haberse aplicado.` |
| Verificación main | Tras el merge, `GET repos/{slug}/git/ref/heads/main` debe devolver `object.sha == sha` de la respuesta del PUT (squash/rebase pueden producir un SHA distinto al head del PR). Mismatch o GET fallido → `audit.merge = null`, outcome `failed`, exit 1, `sha` top-level conserva el head de la rama. |
| Tracking | Best-effort LOCAL: si `objectExists(cwd, mergeSha)` → `updateMainTrackingRef` a `refs/remotes/origin/main` (sin tocar `refs/heads/main`); si falla, warning y exit 0. Si el SHA del merge no existe localmente → warning "el SHA del merge no existe localmente. No se ejecutó git fetch ni git push." y exit 0 (la próxima corrida de push-api abortará en reconcile y pedirá `git fetch`). Nunca `git fetch` ni `git push`. |
| Audit | `merge: { method, pr, sha }` donde `sha` es el SHA del merge (respuesta del PUT). Top-level `sha` queda como head de la rama. JSON plan incluye campo aditivo `merge: <metodo|null>`. |
| Ejemplo | `g360 push-api --apply --verify "npm test" --merge squash` (si no hay `npm test`: `--no-verify --reason "..."`). |

---

### `g360 sync-check`

Auditoría **read-only** de drift local↔remoto por GitHub REST API. Compara las
ramas locales y las remotas (obtenidas vía `gh api GET repos/{slug}/branches`)
sin hacer fetch, push, ni escritura alguna. Exit codes: `0` ok / `1` drift /
`2` error.

```bash
g360 sync-check [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-d, --dir <ruta>` | Repo git, raíz del ecosistema o carpeta `projects` | `.` |
| `--ecosystem` | Auditar todos los repos bajo `<dir>/projects` (o `<dir>` si su basename es `projects`) | `false` |
| `--json` | Salida JSON pura en stdout (un solo documento) | `false` |

**Target (modo repo, sin `--ecosystem`):**

- `--dir`/cwd se resuelve con `git rev-parse --show-toplevel`. Si falla → error
  global `REPO_NO_VALIDO` (exit 2).

**Target (modo ecosystem, con `--ecosystem`):**

- Si basename(`--dir`) === `projects` → se usa esa carpeta.
- Si no, se asciende desde `--dir`/cwd buscando un subdirectorio `projects`
  existente. Si no se encuentra → error global `PROJECTS_NO_ENCONTRADO` (exit 2).
- Se descubren solo **hijos inmediatos** no ocultos (no empiezan con `.`),
  se excluye `.trees`, que tengan entrada `.git` (archivo o dir) y que
  validen con `git rev-parse --show-toplevel` == el hijo (normalizado,
  case-insensitive en win32). Se ordenan por nombre.
- Si 0 repos → error global `SIN_REPOS` (exit 2).

**Allowlist read-only (estricto):**

- API: solo `ghApi(endpoint, 'GET')` (`gh api <endpoint> --method GET`).
- Git local permitido: `rev-parse --show-toplevel`, `rev-parse --symbolic --branches`
  (nombres cortos, se acepta `refs/heads/x` y se quita el prefijo),
  `rev-parse --verify --quiet `, `symbolic-ref --quiet --short HEAD`,
  `config --get remote.origin.url`, `config --null --get-regexp
  ^branch\..*\.(remote|merge)$`, `status --porcelain=v1 -z --untracked-files=all`,
  `rev-list --count <rango>` y `cat-file -e ^{commit}` (vía `objectExists`).
- Prohibido: fetch, push, remote, update-ref, for-each-ref, show-ref, métodos
  no-GET, escrituras. Las llamadas propias de sync-check usan
  `GIT_OPTIONAL_LOCKS=0` (y `status` no refresca el index).

**Slug (F-10):**

- Se lee `git config --get remote.origin.url`. Se parsea solo GitHub:
  `https://[user[:pass]@]github.com/owner/repo(.git)?`,
  `ssh://git@github.com/owner/repo(.git)?`,
  `git@github.com:owner/repo(.git)?`. Se quitan credenciales y se normaliza
  `.git`/slash final. Otro host o no parseable → error de repo `SLUG_INVALIDO`.
- Nunca se incluye la URL cruda en mensajes ni JSON (solo `redactToken` para
  detalles de error). No se llama `GET /repos/{owner}/{repo}`.

**Ramas remotas (F-03/F-12):**

- `GET repos/{slug}/branches?per_page=100&page=N` desde page=1. Cada item:
  `name` string no vacío y `commit.sha` de 40 hex lowercase. Si `ghApi` devuelve
  `null`/no-array → `RESPUESTA_API_INVALIDA`.
- Paginar: seguir solo si la página trajo exactamente 100; detener si <100;
  tope duro 50 páginas → `API_PAGINACION_EXCEDIDA`.
- Dedupe: mismo nombre+mismo SHA → uno; mismo nombre+distinto SHA →
  `RESPUESTA_API_INVALIDA`.
- Errores `ghApi`: el `exitCode` es el del proceso `gh`, no el HTTP. Se extrae
  HTTP con `/\bHTTP\s+(\d{3})\b/` sobre `err.message`/`err.stderr`. Mapeo a
  `API_ERROR` (mensaje redactado con `redactToken`); 403/429 → límite/denegación;
  404 → repo inaccesible/slug. Sin reintentos propios (ghApi ya reintenta GET
  ≤3).

**Inspección local + tracking (F-07/F-08/F-09):**

- Ramas locales: `rev-parse --symbolic --branches` (nombres cortos).
- Rama actual: `symbolic-ref --quiet --short HEAD`; si falla dentro de repo
  válido ⇒ detached (`ramaActual:null`, `headDetached:true`, no es error).
- Repo vacío/unborn: `symbolic-ref` devuelve nombre (p.ej. `main`) sin ramas
  locales; si el remoto tiene ramas → cada una `solo-remota` (drift); si remoto
  vacío → `ok` con `ramas` que contiene `main` (`presencia:'ausente'`,
  `estado:'ok'`) y la vista `main` con `presencia:'ausente'`.
- Dirty: `status --porcelain=v1 -z --untracked-files=all` con
  `GIT_OPTIONAL_LOCKS=0`; salida no vacía → `dirty:true`; fallo → error de repo
  y `dirty:null`.
- Tracking: `config --null --get-regexp '^branch\..*\.(remote|merge)$'`.
  Formato real: `clave CRLF valor` terminada en NUL
  (`branch.main.remote\r\norigin\0branch.main.merge\r\nrefs/heads/main\0`).
  Parseo: split por `\0`, en cada entrada split en el primer newline;
  ignorar vacías; exit 1/sin entradas → mapa vacío (no error). Rama por sufijo
  (`.remote`/`.merge` tras `branch.`); soporta ramas con puntos y `/`
  (`feat/x.y`).
- `tracking.configurado` = `remote === 'origin' && merge === 'refs/heads/<rama>'`.
  `tracking.ref` = `refs/remotes/origin/<rama>`; `tracking.sha` =
  `refSha(cwd, ref)` (null si no existe); `coincideRemoto` =
  `sha != null && sha === remotoSha`.
- Estado de rama: `ok` si presencia ambos && localSha===remotoSha &&
  tracking.configurado && tracking.sha===remotoSha. `drift` si solo-local/
  solo-remota, SHA distintos verificables, o tracking faltante/stale (aun con
  localSha===remotoSha). `no-verificable` si ambos && SHA distintos &&
  `!objectExists(cwd, remotoSha)` (ahead/behind null; motivos
  `['SHA_DIFERENTE','NO_VERIFICABLE', ...tracking]`; cuenta como drift).
- Ahead/behind cuando verificable: `ahead = rev-list --count
  <remotoSha>..<localSha>`, `behind = rev-list --count <localSha>..<remotoSha>`.
  Si rev-list falla pese al guard → error de repo. Solo-local/solo-remota:
  ahead/behind null.
- Motivos: `SOLO_LOCAL`, `SOLO_REMOTA`, `SHA_DIFERENTE`, `NO_VERIFICABLE`,
  `TRACKING_FALTANTE` (no configurado), `TRACKING_STALE` (configurado pero ref
  sha != remotoSha, incl. null).

**`main` (F-04):**

- Siempre presente en cada repo; se analiza con las mismas reglas. Si ausente
  en ambos lados → `presencia:'ausente'`, `estado:'ok'`, sha/atrás null,
  tracking `{configurado:false,remote:null,merge:null,ref:null,sha:null,
  coincideRemoto:false}`, `motivos:[]`.
- `ramas` incluye main junto al resto (orden por nombre, duplicado intencional
  documentado: la vista `main` se cuenta una sola vez). Main no duplica el
  conteo de `noVerificables`.

**Repo:**

- `error` si falló lectura necesaria (slug/API/git/rev-list/status): guardar
  `error:{codigo,mensaje}`, conservar `ramaActual/dirty` si se conocieron
  (`dirty:null` si status falló), `ramas:[]` si la API falló.
- Si no: `drift` si `dirty` o alguna rama/main no ok; si no `ok`.

**Global / salida:**

- Secuencial por repo. `estado` global: `error` si algún repo error (gana a
  drift), `drift` si algún drift, si no `ok`. Exit 2/1/0. En `--ecosystem` se
  continúa con los demás repos tras un error.
- `resumen: { repos, ok, drift, noVerificables, errores }`: repos total;
  ok/drift/errores = conteo de repos por estado; noVerificables = total de ramas
  (excluyendo la vista `main` duplicada) con estado `no-verificable`.

**Salida humana (no-json):**

```
🔍 g360 sync-check — repo|ecosystem
Objetivo: <ruta>

[ok|drift|error] <nombre> (<slug|sin slug>)
  Árbol sucio: sí|no|desconocido
  <rama>: presencia=<ambos|solo-local|solo-remota>; ahead=<n|->; behind=<n|->; tracking=<ok|faltante|stale|n/a>; estado=<ok|drift|no-verificable>
  no verificable: el SHA remoto no existe localmente
...
  [error: <codigo>: <mensaje>]  ← si doc.error global (p.ej. tras "Objetivo:")
Resumen: N repos · X ok · Y drift · Z no verificables · E errores
✅ Sin drift. | ⚠️ Drift detectado. | ❌ Error: la auditoría no se completó.
```

- tracking humano: `n/a` si presencia!=ambos; `faltante` si !configurado;
  `stale` si configurado y tracking.sha!==remotoSha; `ok` si coincide.
- Repo con error: línea `  error: <codigo>: <mensaje>`; continuar el resto.
- Última línea: si estado error → `❌ Error: la auditoría no se completó.`
  (aunque haya drift); si drift → `⚠️ Drift detectado.`; si ok →
  `✅ Sin drift.`

**Salida `--json`:**

Una sola llamada `console.log(JSON.stringify(doc))` a stdout con TODO el
documento (sin banners/logs). Esquema:

- top-level: `schemaVersion:1`, `comando:'sync-check'`, `modo:'repo'|'ecosystem'`,
  `objetivo`, `estado`, `resumen`, `repos`, `error:null|{codigo,mensaje}`.
- repo: `nombre, ruta, slug (string|null), estado, ramaActual (string|null),
  headDetached, dirty (bool|null), ramas, main, error (null|{codigo,mensaje})`.
- rama: `nombre, presencia:'ambos'|'solo-local'|'solo-remota' (main admite
  'ausente'), estado:'ok'|'drift'|'no-verificable', localSha, remotoSha,
  ahead (number|null), behind (number|null),
  tracking:{configurado,remote,merge,ref,sha,coincideRemoto}, motivos:[]`.
- Errores manejados quedan dentro del JSON (no stderr requerido).

**Códigos de error:** `SIN_REPOS`, `PROJECTS_NO_ENCONTRADO`, `REPO_NO_VALIDO`,
`SLUG_INVALIDO`, `GIT_ERROR`, `API_ERROR`, `RESPUESTA_API_INVALIDA`,
`API_PAGINACION_EXCEDIDA`.

**Ejemplos:**

```bash
# Repo actual (modo repo)
g360 sync-check

# Otro repo
g360 sync-check -d ../otro-repo

# Todo el ecosystem bajo cwd/projects
g360 sync-check --ecosystem

# Ecosystem bajo una ruta dada
g360 sync-check --dir C:\ruta\G360-ecosystem --ecosystem

# Salida JSON para CI
g360 sync-check --json --ecosystem
```

**Read-only:** ningún comando modifica el working tree, el index ni los refs
locales/remotos. Solo lectura.

---

### `g360 workspace`

Inicializa y sincroniza la estructura de un **workspace G360** (AGENTS.md,
WORKTREES.md, README.md, `projects/COLA.md`, `templates/README_TEMPLATE.md`,
`projects/.trees/.gitignore` y `workspace.json`). Los archivos gestionados usan un
marker block `<!-- g360:workspace:begin -->` / `<!-- g360:workspace:end -->`
distinto del bloque `g360:agents` de `g360 agents`; nunca se toca lo que
quede fuera del bloque.

```bash
g360 workspace init [dir] [opciones]
g360 workspace sync [dir] [opciones]
```

#### `g360 workspace init [dir]`

Crea (o actualiza idempotentemente) la estructura de un workspace G360.

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `[dir]` | Directorio destino | `.` |
| `--name <nombre>` | Nombre del workspace | `workspace` |
| `--force` | Actualiza el bloque dentro del marker de archivos gestionados que difieren (sin él se preservan) | `false` |
| `--dry-run` | Previsualizar sin escribir archivos | `false` |

**Comportamiento:**
- Crea `AGENTS.md`, `WORKTREES.md`, `README.md`,
  `templates/README_TEMPLATE.md`, `workspace.json` (v1), `projects/COLA.md`
  (solo si no existe) y `projects/.trees/.gitignore` (con `*`).
- `init` es idempotente: ejecutarlo dos veces da el mismo archivo.
- Archivo existente **sin** marker = `preserved`, nunca se sobrescribe (ni con `--force`).
- `COLA.md` y `workspace.json` nunca se sobrescriben.
- `--dry-run` no crea ni directorios ni archivos.

**Ejemplos:**

```bash
# Inicializar workspace en el directorio actual
g360 workspace init --name mi-workspace

# Previsualizar sin escribir
g360 workspace init --name mi-workspace --dry-run

# Refrescar solo archivos con marker (no toca archivos sin marker)
g360 workspace init --force
```

#### `g360 workspace sync [dir]`

Actualiza solo la **allowlist exacta** dentro de markers:
`AGENTS.md`, `WORKTREES.md`, `README.md`, `templates/README_TEMPLATE.md`.

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `[dir]` | Directorio destino | `.` |
| `--dry-run` | Previsualizar sin escribir archivos | `false` |

**Comportamiento:**
- Actualiza solo los 4 archivos de la allowlist, dentro del marker workspace.
- `COLA.md`, `workspace.json`, `projects/.trees/` y cualquier extra en
  `templates/` se preservan (nunca se tocan).
- Reporta `create` / `update` / `unchanged` / `preserved` por archivo.
- `--dry-run` no escribe nada.
- Precondición: `workspace.json` debe existir y ser válido (v1). Si falta o es inválido, `sync` sale con código 2 sin escribir nada.
- `workspace.json` exige `version: 1`; `remote` permite `""` (placeholder) o string; `additionalProperties: false`. No se infiere URL de catalog.json.

**Códigos de salida:** `0` ok / `2` error de uso o validación (p.ej. `--bogus`, ruta con symlink/junction, destino con `.git` que no es raíz de workspace, `workspace.json` ausente/inválido en sync).

**Ejemplos:**

```bash
# Sincronizar archivos gestionados del workspace
g360 workspace sync

# Previsualizar cambios sin escribir
g360 workspace sync --dry-run
```

**Salida de ejemplo:**

```text
🔄 g360 workspace sync

  Destino: C:\...\mi-workspace

  + create   AGENTS.md          archivo ausente: se crea con bloque marker
  ~ update   WORKTREES.md       contenido diferente dentro del marker: se actualiza
  = unchanged README.md         contenido equivalente (CRLF->LF normalizado): sin cambios
  • preserved projects/COLA.md  COLA.md: protected, sync nunca la toca
  • preserved workspace.json    workspace.json: protected, sync nunca la toca
  • preserved projects/.trees/  projects/.trees: preserved, sync nunca lo toca

  + creados: 1   ~ actualizados: 1   = sin cambios: 1   • preservados: 3

✅ Workspace sincronizado.
```

**Protección (ADV-001/ADV-002):**
- `init`/`sync` solo actualizan el contenido **DENTRO** del marker
  `<!-- g360:workspace:begin -->` … `<!-- g360:workspace:end -->`.
- El bloque `g360:agents` de `g360 agents` se preserva intacto; son markers
  distintos.
- `COLA.md` y `workspace.json` nunca se sobrescriben.

---

### `g360 workspace bootstrap [dir]`

Clona los repositorios declarados en el catálogo explícito
`<dir>/workspace.catalog.json` bajo `<dir>/projects/<name>`, **a menos que exista
un `workspace.json` v2 válido**, en cuyo caso `workspace.json v2` es la fuente
exclusiva y tiene precedencia total sobre el catálogo (el catálogo no se lee ni
se valida). Todo el plano se valida antes de escribir o clonar nada.
`workspace.json` v1 nunca se modifica: si ya existe se valida como precondición
(inválido => exit 2) y, tras clonar, se reutilizan `initWorkspace` (si falta) o
`syncWorkspace` (si existe) para mantener la estructura del workspace.

**Tabla de fuentes de repos (Q-028d-2):**

| `workspace.json` | Origen usado para clonar | ¿Se lee/valida `workspace.catalog.json`? |
|------------------|--------------------------|------------------------------------------|
| v2 válido con `repos[]` | **`workspace.json` v2** (fuente exclusiva) | No (ignorada, solo se comprueba su existencia para el aviso de precedencia) |
| v1 válido (o ausente `repos`) | `workspace.catalog.json` | Sí |
| Ausente `workspace.json` | `workspace.catalog.json` | Sí (si falta => 0 clones + aviso, exit 0) |
| Inválido (v1 o v2) | — | No; aborta con exit 2 antes de leer el catálogo |

**Notas de diseño:**

- `sync` preserva `workspace.json` byte a byte y acepta v1 y v2; `repos[]` no es
  consumido por `sync`. `init` sigue emitiendo `workspace.json` v1.
- No hay migración automática v1→v2 ni `init --v2`.
- El campo `branch` de cada entrada es **metadata** (rama detectada localmente:
  HEAD → origin/HEAD → refs/heads/main). `g360 workspace bootstrap` **no la usa
  para clonar**; solo se registra.
- Aviso de precedencia literal cuando v2 gana: `Precedencia: workspace.json v2
  gana; workspace.catalog.json ignorado.` (o `... (workspace.catalog.json no
  presente).`). `bootstrap` **no modifica** `workspace.json`.

```bash
g360 workspace bootstrap [dir] [opciones]
g360 workspace bootstrap --dir <ruta> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `[dir]` | Directorio destino donde vive `workspace.catalog.json` y `projects/` (tiene prioridad sobre `--dir`) | `.` |
| `--dir <ruta>` | Alternativa a `[dir]` | `.` |
| `--dry-run` | Previsualizar sin escribir ni clonar | `false` |
| `--yes` | Saltar confirmación y proceder a clonar | `false` |

**Catálogo (`workspace.catalog.json`):**

Schema en `src/schemas/workspace-catalog-schema.json` (draft 2020-12):
`{ "version": 1, "repos": [{ "name", "url" }] }`. `name` en kebab-case; `url`
sin credenciales, query ni fragment. No tiene campo `branch` ni
`schemaVersion` (el nombre viejo se rechaza). Ejemplo mínimo en
`src/assets/workspace/examples/workspace.catalog.json` (`version: 1`,
`repos: []`).

**Límites:**

- Tamaño máximo del catálogo: 256 KB.
- Máximo de repos: 200.
- Si el catálogo falta: **0 clones + aviso**, exit 0 (no se inventan URLs).

**Seguridad:**

- La raíz destino (`targetDir`) y cada destino `<dir>/projects/<name>` se
  validan con `lstat` componente por componente (incluye `projects/` y el
  propio destino): cualquier symlink/junction aborta con exit 2.
- Se re-lstat padre y destino inmediatamente antes de cada clone; si aparece un
  symlink/junction o el destino se materializa, se aborta el lote sin destruir
  nada. Nunca se crea el destino antes de clonar; `projects/` se crea con
  `mkdirSync` recién después del plan y de la confirmación (no en dry-run).
- URLs aceptadas solo: `https://host/ruta`, `ssh://git@host[:puerto]/ruta`
  (usuario `git` sin password) y `git@host:ruta` (scp-style). Se rechazan
  `file://`, `git://`, `ftp://`, `http://`, rutas locales/Windows (`C:\`,
  `/abs`, `./`, `../`), credenciales en https, password en ssh, query,
  fragment, whitespace, opciones git (`-...`), `::`/`ext::` y destinos sin
  ruta. Todos los mensajes de validación temprana sanitizan la URL impresa
  (sin userinfo) en todas las ramas: espacios, nulos, `::`, opción `-`, ruta
  local, backslash, query/fragment y scp-style sin `://`
  (`user:secret@host:repo` se imprime como `host:repo`). Los mensajes de
  plan/clone solo usan la URL sanitizada. La identidad normalizada usa host en
  minúsculas con puerto default omitido (443/22), sin transporte ni usuario.
- Git se ejecuta con `spawn` (`shell:false`, `cwd`, `windowsHide:true`, args
  array) y timeout de 120s; allowlist **exacta** de comandos: `--version`,
  `rev-parse --show-toplevel`, `config --get remote.origin.url`,
  `clone <url> <dest>`. Entorno reducido (sin heredar `GIT_*`),
  `GIT_TERMINAL_PROMPT=0`, `GIT_SSH_COMMAND='ssh -oBatchMode=yes'`, y
  `protocol.file.allow=never` + `core.hooksPath=` inyectados por entorno de
  configuración.
- La detección de herramientas (`--version`) usa el mismo entorno mínimo que
  git (no hereda `process.env`), `spawn` con `shell:false`, `cwd` y
  `windowsHide:true`, y timeout de 5s.
- Catálogo malformado (JSON `null`, `repos: [null]`, propiedades extra como
  `branch`) produce errores estructurados (`{valid:false, errors:[...]}`), no
  excepciones tipo `TypeError`.

**Idempotencia y fail-loud:**

- Si `<dir>/projects/<name>` ya es un repo git propio:
  - `origin` equivalente (misma identidad normalizada) => `unchanged`, no se
    clona de nuevo. Si el transporte difiere (https vs ssh/scp) se reporta
    explícitamente `origin equivalente (transporte distinto)`. Si el transporte
    es el mismo, `origin equivalente`.
  - `origin` distinto => error `ORIGIN_MISMATCH`, exit 2, no se destruye ni
    re-clona.
- Directorio vacío existente en `<dir>/projects/<name>` => se trata como
  destino clonable (git clone lo acepta), no es error.
- Directorio parcial **no vacío** sin `.git` => error `PARTIAL_DIR`, exit 2, no
  se borra automáticamente.
- `--dry-run` con errores de plan (origen distinto, parcial, symlink) reporta
  las entradas y sale con exit 2; sin errores sale 0 y no escribe ni clona.
  Además, en dry-run sin errores se reporta el **plan de init/sync del
  workspace** (`Plan workspace init|sync`, archivos que se crearían,
  actualizarían, quedarían igual o se preservarían) reutilizando
  `initWorkspace`/`syncWorkspace` en dry-run, sin escribir nada.
- En ejecución real con éxito, tras clonar (o si no hay clones) se presenta el
  **resultado de init/sync** del workspace (`Workspace init|sync`, entradas
  por archivo y contadores `creados`/`actualizados`/`sin cambios`/
  `preservados`), no solo los fallos. Un error de init/sync se reporta como
  aviso y no cambia el exit code.
- Éxito de clone: `clonar` una sola vez; una segunda ejecución deja los repos
  en `unchanged`.

**Confirmación:**

- Se pide una sola vez por lote solo si hay clones pendientes. `--yes` la
  salta. 0 clones => sin prompt, exit 0.
- En TTY usa `node:readline` (ESM); sin TTY y sin `--yes` aborta con exit 2.
  Respuesta negativa/cancelada => exit 2 sin clonar.

**Resumen y auditoría:**

- Contadores separados: `cloned`, `unchanged`, `failed`, `skipped`,
  `originMismatch`, `errors`. `failed` (clone fallido) se suma a `errors` y
  nunca cae en `skipped`.
- Valida el `workspace.json` v1 existente como precondición (inválido => exit
  2, sin clonar). Tras clonar con éxito reutiliza `initWorkspace`/`syncWorkspace`
  de Q-028a para mantener la estructura (nunca sobrescribe `workspace.json`);
  en `--dry-run` reutiliza los mismos planes sin escribir y los presenta.
- Al final ejecuta la auditoría ecosistémica informativa como **librería**
  (`auditWorkspaceInformative`), no como proceso: no instala ni usa red, no
  cambia el exit code, omite repos sin `node_modules` (sin falso rojo) y un
  fallo interno se reporta como aviso. Solo corre si no es `--dry-run` y el
  bootstrap terminó con exit 0. Cuando procesa repos, imprime un resumen de la
  auditoría (auditados / omitidos / con fallos).
- Herramientas: `git` y `node` son requisitos duros (ausentes => exit 2 con
  mensaje accionable); `gh`, `python`, `python3` y `opencode` son solo avisos.
  `herdr` se sondea solo con `HERDR_ENV=1` (si falta, aviso); si `HERDR_ENV`
  no es `1`, no se emite nada.

**Tabla de exit codes (solo 0 y 2):**

| Código | Significado |
|--------|-------------|
| `0` | OK: catálogo ausente (0 clones + aviso), 0 clones, dry-run sin errores de plan, o todos los repos clonados / sin cambios (`unchanged`). |
| `2` | Error de uso (`--bogus`), catálogo inválido o malformado, `workspace.json` inválido (v1 o v2), error de plan (origen distinto, directorio parcial sin `.git`, destino no-dir, symlink/junction), `--dry-run` con errores de plan, herramientas duras faltantes, sin TTY y sin `--yes`, confirmación cancelada, o clone fallido. |

**Ejemplos:**

```bash
# Bootstrap en el directorio actual (pide confirmación si hay clones)
g360 workspace bootstrap

# Bootstrap en otro directorio (posicional) sin confirmar
g360 workspace bootstrap ../mi-workspace --yes

# Equivalente con --dir
g360 workspace bootstrap --dir ../mi-workspace --yes

# Previsualizar qué se clonaría sin escribir nada
g360 workspace bootstrap --dry-run
```

**Salida de ejemplo:**

```text
📥 g360 workspace bootstrap

  Destino: C:\...\mi-workspace

  ⚠️  gh no detectado (opcional, solo aviso)

  + cloned          repo-a  Clonado OK en "C:\...\mi-workspace\projects\repo-a".
  = unchanged       repo-b  origin equivalente (transporte distinto: origin usa ssh, catálogo usa https): "...". Sin cambios.
  ! origin-mismatch repo-c  El repo ya existe en "..." pero origin="..." no equivale al catálogo "...". No se destruye ni se re-clona (fail-loud).

  + clonados: 1   = sin cambios: 1   ! origen distinto: 1   ✗ fallidos: 0   • omitidos: 0   ✗ errores: 2

  ⚠️  Bootstrap con errores (exit 2). Revisar avisos y entradas arriba.
```

### `g360 seed-workspace-catalog` (script de repositorio)

Regenera el catálogo de repositorios
`src/assets/workspace/examples/workspace.catalog.json` a partir de los
**checkouts locales** bajo un directorio `projects/`. No toca la red: lee
`git remote -v` y las refs locales de cada repo, valida todo y escribe JSON
determinista (LF, orden alfabético case-insensitive, `\n` final).

```bash
node scripts/seed-workspace-catalog.mjs --projects <dir> --output <file> [--check]
```

También disponible como script npm: `npm run seed:workspace-catalog`.
**Repo-only:** el directorio `scripts/` no está en `files[]` de `package.json`,
por lo tanto este script **no viaja en el paquete npm** publicado; solo existe
en el checkout del repositorio.

**Propósito:** regenerar el asset golden del catálogo desde los checkouts
locales del ecosistema, para que `g360 workspace bootstrap` tenga una fuente
de verdad de repositorios actualizada sin consultar GitHub.

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--projects <dir>` | Directorio que contiene los checkouts de los repos (cada subdirectorio con `.git`). Requerido. |
| `--output <file>` | Ruta del archivo JSON de salida (el asset del catálogo). Requerido. |
| `--check` | Compara el resultado determinista con el archivo existente sin escribir: `0` idéntico, `1` difiere o no existe, `2` error. |

**Códigos de salida:**

| Código | Significado |
|--------|-------------|
| `0` | OK: output escrito (sin `--check`) o output idéntico al esperado (`--check`). |
| `1` | `--check`: el output difiere o no existe. |
| `2` | Error de uso (opción desconocida, falta `--projects` o `--output`), error de validación (nombre reservado de Windows, nombre fuera de kebab-case, nombre > 64 caracteres, URL inválida, nombre duplicado case-insensitive, URL duplicada normalizada), directorio de proyectos inexistente, o fallo de escritura atómica. |

**Comportamiento SKIP:**

- Un subdirectorio con `.git` pero **sin origin fetch** (o donde `git remote -v` falla) se **excluye** del catálogo con un aviso `SKIP ...` en stderr. Motivo: su URL remota no es verificable, así que no puede incluirse de forma confiable.
  - Ejemplo real del ecosistema: `g360-ventas-reportes` queda excluido porque no tiene origin fetch configurado.
- Directorio sin `.git`, archivo (no directorio) y `.git` symlink se ignoran.

**Branch = metadata:**

- El campo `branch` de cada entrada es **metadata** (rama detectada localmente: HEAD → origin/HEAD → refs/heads/main). `g360 workspace bootstrap` **no la usa para clonar** en Q-028d-1; solo se registra en el catálogo.

**Determinismo:**

- JSON estable: `JSON.stringify` con 2 espacios, salto de línea LF y `\n` final, repos ordenados alfabéticamente (case-insensitive). Volver a ejecutar sobre los mismos checkouts produce un archivo idéntico.

**Escritura atómica:**

- Escribe en un archivo temporal (`.nombre.tmp-<pid>-<hex>`) junto al destino, hace `fsync`, y renombra (`rename`) sobre el destino. Rechaza si el destino es un directorio o symlink/junction. Si falla, se limpia el temporal para no dejar basura.

**Gate:**

- `node scripts/validate-assets.js` valida el asset generado contra
  `src/schemas/workspace-catalog-schema.json` (publica el gate antes de publicar).

---
### `g360 task start|status`

Gestiona tareas del workspace de forma **local** (sin fetch/push/merge ni
operaciones remotas). Crea el worktree y la rama, registra metadatos de la
tarea y actualiza `projects/COLA.md` a `en curso`.

```bash
g360 task start <repo> <task-id> [opciones]
g360 task status [--dir <ruta>]
```

**Resolución de workspace:** `--dir` (o el cwd) se resuelve **ascendiendo**
hasta encontrar un `workspace.json` v1 válido. Los symlinks/junctions se
rechazan en `--dir` y en los componentes que cuelgan de la raíz del workspace;
**no** se recorre desde la raíz del filesystem, para no fallar por symlinks del
sistema (p. ej. `/tmp` -> `/private/tmp` en macOS, o OneDrive) ajenos al
workspace. Si no existe un workspace válido => exit 2. Podés pasar un
subdirectorio (p. ej. `--dir workspace/projects`) y se usa la raíz del
workspace.

**Layout:**

```text
projects/COLA.md                                    estado de tareas (fila Estado)
projects/<repo>/                                    repo git (checkout base)
projects/.trees/<repo>/<rama>/                      worktree de la tarea
projects/.trees/<repo>/.tasks/<task-id>.json        metadatos (fuera de todo worktree)
```

- **Rama por defecto:** `feat/<task-id-normalizado>-task` (`--branch` la
  reemplaza). Si la rama contiene `/`, el destino usa esos segmentos bajo
  `.trees/<repo>/`.
- **Nombre de repo:** debe ser **kebab-case en minúsculas**
  (`^[a-z0-9]+(?:-[a-z0-9]+)*$`); se rechazan mayúsculas/diferencias de case,
  traversal (`..`, `/`, `\`), rutas absolutas y nombres reservados de Windows.
  En `task status` los repos de filas COLA `en curso` se validan antes de
  cualquier `path.join`/`git -C`; el directorio real debe coincidir en case
  (comparación case-insensitive en Windows, `lstat` + `path.resolve` exacto en
  Linux).
- **Normalización de `<task-id>`:** lowercase, no-alfanuméricos por `-`,
  colapsar `-+`, trim `-` (p. ej. `Q-028c-1` => `q-028c-1`). Se rechaza si
  queda vacío, si contiene pipes/saltos de línea, o si algún segmento de rama
  es un nombre reservado de Windows (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`,
  `LPT1-9`; case-insensitive).
- **ID canónico: la COLA manda.** Si la fila de la tarea ya existe en COLA.md,
  el `displayId` que se guarda en metadatos y devuelve `task start` es el ID
  tal cual está escrito en la fila (`row.idRaw`), no el que pasó el usuario.
  Si el input es un alias del mismo ID normalizado (p. ej. `Q-1` para una fila
  `Q_1`), se emite un **warning explícito** (`ID "Q-1" es alias de "Q_1" ...;
  se usa el ID de la COLA.`) y se usa el ID de la COLA; el input no se rechaza.
  Si la COLA tiene dos filas con el mismo ID normalizado (p. ej. `Q_1` y
  `Q-1`), la operación aborta con error de duplicado (exit 2) sin editar ni
  reportar.
- **Metadatos:** `projects/.trees/<repo>/.tasks/<id>.json` (ex
  `.g360-task.json`, movido fuera del worktree para no ensuciar `git status`).
  Es una **excepción operativa fuera de Git**: vive bajo `.trees/` (ignorado
  con `*` por `projects/.trees/.gitignore`). Identifica la tarea pero **no
  prevalece sobre COLA**.
- **Reglas de verdad:** worktree y rama son registro Git (una rama no puede
  estar en dos worktrees); el estado de la tarea es la fila de COLA; los
  metadatos solo identifican. Si COLA y metadatos discrepan, `task status`
  muestra la discrepancia y `start` aborta cuando la identidad (repo, task-id,
  rama, worktree) no es reconciliable.
- **COLA real no es tabla limpia:** se escanean líneas tipo-fila en todo el
  archivo respetando escapes `\|` en celdas (parseo y reemplazo no hacen
  `split('|')` plano) y se edita **solo la celda Estado in-place** (sin
  re-serializar el archivo). Si la fila no existe, se agrega al final de la
  primera tabla con header; si no hay header, se agrega una tabla mínima. El
  campo Repo se divide por coma para detectar otra tarea `en curso` en el mismo
  repo. Si la fila existente está `hecha` o `descartada`, no se reinicia. IDs
  de tarea duplicados en COLA (comparados normalizados) => exit 2 sin editar ni
  reportar.
- **Escritura atómica de COLA:** se escribe un temporal en el mismo directorio
  de `COLA.md`, se le copia el `mode` del archivo original y se reemplaza con
  `rename` (atómico en el mismo volumen; el rename reemplaza el inodo, por eso
  se preserva el modo). Compare-and-swap por hash del contenido leído antes y
  justo antes del rename. Ventana TOCTOU mínima: entre la re-verificación del
  hash y el `rename` (microsegundos) otro proceso sin lock cooperativo podría
  reescribir el archivo; no hay lock portable entre procesos en el filesystem.
  Si el archivo cambió => error `modificación concurrente` (exit 2).
  `EPERM`/`EACCES`/`EBUSY` (archivo abierto en editor) => error claro: cerrar
  el editor y **reejecutar `g360 task start` completo** (el comando es
  idempotente y auto-reparable: la reejecución completa estados parciales de
  forma coherente). La COLA se escribe siempre después de worktree y
  metadatos.
- **Base:** por defecto es el `HEAD` del repo principal al momento del
  `start`, capturado y guardado en metadatos. La idempotencia no re-deriva la
  base: si `HEAD` difiere de la registrada, la reinvocación (`unchanged` o
  `repaired`) **no falla**, conserva la base de los metadatos y reporta el
  warning `BASE_CHANGED`, continuando con exit 0 (así la auto-reparación sigue
  operativa aunque `main` haya avanzado). En una creación nueva (`created`) no
  aplica: la base se registra en ese momento.
- **Idempotencia y auto-reparación (criterio 3):** una segunda invocación con
  el mismo `(repo, task-id)` y la misma rama no crea otra rama ni otro
  worktree ni reescribe metadatos; solo reconcilia la fila COLA a `en curso` si
  hace falta. Si falta el worktree de una rama existente (o el directorio
  registrado) se crea/recupera el worktree; si faltan metadatos de un worktree
  existente se completan; si la identidad (repo/task-id/rama/worktree) difiere
  se aborta con exit 2. Si `HEAD` avanzó respecto de la base registrada, la
  reinvocación continúa con exit 0 y warning `BASE_CHANGED`. `start` reporta
  `action: repaired` cuando completa piezas faltantes.
- **Otra tarea en curso:** se detecta en COLA (repo separado por coma) y en
  metadatos `.tasks/*.json` con estado `en curso`; una sola tarea `en curso` por
  repo. Metadatos en `en revision` y los históricos (`hecha`/`descartada`) no
  bloquean nuevos starts del mismo repo (su limpieza corresponde a Q-028c-2).
- **`--dry-run`:** ejecuta las validaciones (rutas, workspace, repo git +
  `rev-parse --show-toplevel`, rama, ocupación de rama/destino, metadatos,
  COLA) y reporta el plan de worktree+metadatos+COLA; no crea
  directorios/archivos/ramas ni worktrees, no toca COLA y no invoca Herdr.
- **Herdr (auxiliar):** solo si `HERDR_ENV=1` (o adaptador inyectado en
  tests) se intenta abrir un workspace/tab con cwd explícito (`herdr workspace
  create --cwd ... --label g360/<repo>`), timeout total <=3s. Antes de abrir
  comprueba disponibilidad (`herdr --version`) y capacidad (`herdr workspace
  create --cwd`); reporta estado `opened` o `degraded` con `reason`. No cierra
  ni mueve tabs existentes; preservar el foco depende de la capacidad de Herdr.
  Cualquier fallo de Herdr agrega un warning y **nunca** convierte el éxito
  local en fallo (exit 0). El timeout de `options.timeoutMs` se clampe a <=3s
  y el adaptador nunca lanza.
- **Resultado de `task status`:** `{status, entries, summary, exitCode}` (más
  `workspaceDir`, `colaPath`, `repos`, `worktrees`, `tasks`, `colaEnCurso`,
  `discrepancies`). `entries` es el array de worktrees con
  `{repo, branch, path, taskId, colaEstado}`; `taskId` y `colaEstado` son
  `null` si el worktree no tiene metadatos o fila COLA asociada. `summary`
  incluye los contadores (`repos`, `worktrees`, `entries`, `tasks`,
  `colaEnCurso`, `discrepancies`).
- **Guardian / Nivel C:** `start`/`status` no verifican, commitean, mergean ni
  publican. `g360 task finish` (Q-028c-2a, abajo) es Nivel C con aprobación
  humana explícita (`--yes` o `--dry-run`) y solo hace local: verifica,
  commitea en la rama del worktree y pasa COLA a `en revision`; merge, push y
  limpieza solo se planifican.

**Opciones de `task start`:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `<repo>` | Nombre del repo bajo `projects/` (debe existir y ser repo git; si no, `g360 workspace bootstrap`) | - |
| `<task-id>` | ID de tarea (fila COLA / nombre de metadatos) | - |
| `--branch <rama>` | Rama a crear | `feat/<task-id-normalizado>-task` |
| `--dir <ruta>` | Raíz del workspace | `.` |
| `--dry-run` | Previsualizar sin crear worktree/rama/metadatos ni tocar COLA | `false` |

**Opciones de `task status`:** `--dir <ruta>` (default `.`). Es **read-only**:
muestra worktrees registrados en Git, metadatos, COLA en curso y discrepancias
sin modificar archivos ni refs.

**Códigos de salida (`start` y `status`):**

| Código | Significado |
|--------|-------------|
| `0` | OK (`start` creado, reparado o idempotente; `dry-run`; `status` aunque reporte discrepancias; fallo de Herdr degradado a warning). |
| `2` | Error de uso (`--bogus`, falta argumento) o validación (workspace sin `workspace.json` v1 válido, repo inexistente/no git o nombre inválido, rama inválida/ocupada, destino ocupado, otra tarea en curso, ID duplicado en COLA, identidad no reconciliable, COLA ausente o concurrente, symlink/junction, JSON de metadatos inválido). |
| `1` | Solo excepción inesperada no manejada. |

**Ejemplos:**

```bash
# Iniciar Q-028c-1 en g360-cli (rama default feat/q-028c-1-task)
g360 task start g360-cli Q-028c-1 --dir ../G360-ecosystem

# Previsualizar sin escribir
g360 task start g360-cli Q-028c-1 --dir ../G360-ecosystem --dry-run

# Rama explícita
g360 task start g360-cli Q-028c-1 --branch fix/q-028c-1 --dir ../G360-ecosystem

# Ver worktrees, metadatos y estado COLA (read-only)
g360 task status --dir ../G360-ecosystem
```

**Salida de ejemplo (`start`):**

```text
📋 g360 task start

  Repo:      g360-cli
  Tarea:     q-028c-1
  Rama:      feat/q-028c-1-task
  Worktree:  C:\...\projects\.trees\g360-cli\feat\q-028c-1-task
  Base:      19f0852...
  Metadatos: C:\...\projects\.trees\g360-cli\.tasks\q-028c-1.json
  COLA:      C:\...\projects\COLA.md (update)

  ✅ Tarea en curso creada (worktree + rama + metadatos + COLA).
```

**Salida de ejemplo (`status`, con discrepancia):**

```text
📋 g360 task status

  Worktrees registrados:
    - g360-cli/feat/q-028c-1-task  C:\...\projects\.trees\g360-cli\feat\q-028c-1-task  (metadata: q-028c-1)
  Tareas (metadatos):
    - q-028c-1  repo=g360-cli  rama=feat/q-028c-1-task  COLA=pendiente
      ⚠️  discrepancia: COLA estado "pendiente" (esperado "en curso")
  ...
  ⚠️  Discrepancias (1): ...
```

---

### `g360 task finish`

Cierra **localmente** una tarea iniciada con `g360 task start` (Q-028c-2a):
ejecuta la verificación del repo, commitea los cambios en la rama del worktree
y pasa la fila de `COLA.md` de `en curso` a `en revision`. Merge, push y
limpieza solo se **planifican**: este chunk no escribe en remotos ni borra
worktrees/metadatos.

```bash
g360 task finish <task-id> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `<task-id>` | ID de tarea (se normaliza y se buscan sus metadatos bajo `projects/.trees/<repo>/.tasks/`) | - |
| `--dir <ruta>` | Punto de partida; se asciende hasta `workspace.json` v1 válido | `.` |
| `--dry-run` | Ejecuta la verificación y muestra el plan sin commitear ni escribir COLA | `false` |
| `--yes` | Aprobación humana explícita para aplicar (commit + COLA `en revision`) | `false` |
| `--verify <cmd>` | Comando de verificación; pisa la sección `Verificación` de `AGENTS.md` | sección `Verificación` de `AGENTS.md` |
| `--verify-timeout <ms>` | Timeout de la verificación en milisegundos (entero > 0; Commander lo entrega como `options.verifyTimeout`) | `600000` |
| `--local` | Modo local (default; no cambia el comportamiento) | `true` |
| `--remote` | Finish remoto (Q-028c-2b): publica la rama de la tarea (NUNCA main/master) + PR hacia main + verify-remote + COLA `hecha` (sin borrar worktree, rama ni metadatos con PR abierto), solo tras `--yes`. Sin `--yes` (o con `--dry-run`) imprime el PLAN remoto (0 gh, 0 escrituras). | `false` |
| `--reason <texto>` | Motivo opcional; solo se graba en el audit JSONL (no habilita omitir verificación, a diferencia de push-api) | - |
| `--json` | stdout solo JSON; errores y avisos van a stderr | `false` |

- **Aprobación:** sin `--yes` ni `--dry-run` el comando sale 2 sin ejecutar la
  verificación ni escribir nada (Nivel C, aprobación humana explícita).
- **Verificación:** usa `--verify` si se pasa; si no, extrae el primer bloque
  de la sección `Verificación` de `AGENTS.md` del worktree (une las líneas
  útiles con `&&`, ignora comentarios). Si falla o hace timeout (default
  600000 ms; ajustable con `--verify-timeout`) => exit 2, sin commit y sin
  tocar COLA. En timeout se mata el **árbol de procesos** completo
  (`killProcessTree`): en Windows `taskkill /PID <pid> /T /F`; en POSIX se
  spawnea el shell `detached` y se envía `SIGKILL` al grupo (`-pid`), con
  fallback a `child.kill()`. Así no quedan hijos (p. ej. el `node` de la
  suite) vivos reteniendo stdout/stderr.
  - **Salida acotada:** `plan.verify.stdout`/`stderr` y el mensaje de error se
    truncan a las últimas ~30 líneas (`truncateVerifyOutput`, marca
    `[... N líneas omitidas ...]`); además el runner retiene solo una cola
    acotada en memoria (`STREAM_TAIL_MAX_CHARS`). Evita volcar megabytes.
- **Commit:** en la rama registrada del worktree; si no hay cambios reporta
  `sin cambios` (warning `SIN_CAMBIOS`) y no commitea.
- **Riesgos aceptados (sin cambio de comportamiento):**
  - La verificación corre con `shell: true` porque soporta `&&`; el comando
    sale de la sección `Verificación` del `AGENTS.md` del worktree o del
    `--verify` explícito del usuario, y el worktree es dedicado a la tarea.
  - El commit usa `git add -A` sin filtro de secretos: el worktree está
    dedicado a la tarea y su contenido es el que quedó preparado (revisable
    antes con `--dry-run`).
- **COLA:** la fila de la tarea pasa de `en curso` a `en revision` con el
  mismo mecanismo in-place + atómico (temp+rename, CAS por hash) de `task
  start`; si ya está `en revision` es `unchanged` (idempotente). Se exige una
  tabla con header que incluya las columnas `ID` y `Estado`. Decisión de
  diseño (`findEstadoColumnIndex`): sin header con `Estado` **no** se cae a
  "última columna" por heurística; editar por posición puede corromper otra
  celda si la tabla tiene columnas extra/renombradas, así que se sale 2 con
  error claro. Comportamiento estable, sin fallback posicional.
- **CAS concurrente y estado parcial:** antes de commitear se hace un preflight
  CAS de `COLA.md` (relectura + comparación de hash); si `COLA.md` cambió
  durante la verificación se sale 2 **sin crear commit**. Si la COLA cambia
  justo después del commit (race entre el preflight y la escritura atómica), se
  sale 2 reportando estado parcial: el commit ya quedó en la rama y la COLA y
  los metadatos no se actualizaron; se reintenta `g360 task finish` cuando la
  COLA esté estable.
- **Metadata (estado transitorio):** al aplicar, el campo `state` de
  `projects/.trees/<repo>/.tasks/<id>.json` también pasa a `en revision`
  (escritura atómica temp+rename, preserva modo). Así `assertNoOtherMetadata`
  no bloquea nuevos starts del mismo repo: solo `en curso` bloquea. Re-ejecutar
  finish sobre una tarea `en revision` sale 0, no duplica commit
  (`SIN_CAMBIOS`) y deja metadata/COLA sin cambios.
- **Worktree de metadatos:** antes de usarse como `cwd`, `meta.worktree` se
  valida como ruta absoluta; se llama `ensureContained(projects/.trees/<repo>,
  meta.worktree)` (rechaza rutas fuera del árbol de worktrees del repo, aunque
  estén dentro de `.trees/`) y `assertNoSymlinkComponents(worktreePath, root)`,
  que recorre **cada componente** desde la raíz del workspace con `lstat` y
  rechaza si alguno (incluidos `.trees/<repo>` e intermedios) es
  symlink/junction. Cualquier fallo => exit 2 antes de ejecutar la
  verificación.
- **Planes (siempre `executed: false`):** merge (`git merge --no-ff`), push
  (`git push origin <rama>`) y limpieza. El merge target **no está hardcodeado**:
  se resuelve con un **preflight read-only** `git -C projects/<repo>
  symbolic-ref --quiet refs/remotes/origin/HEAD` (de `refs/remotes/origin/trunk`
  sale `trunk`); si falla o no hay `origin/HEAD`, fallback a `main`. Antes de
  armar el plan de merge se hace otro preflight read-only `git -C
  projects/<repo> rev-parse --abbrev-ref HEAD`: si el checkout principal no
  está en `targetBranch`, no se aborta; se agrega el warning `checkout no está
  en la rama de la tarea; el plan asume <targetBranch>` (y el mismo aviso en
  `plan.merge.note`). `plan.merge` incluye `targetBranch` (la rama real
  resuelta), `targetBranchSource` (`origin/HEAD` o `default (fallback: main)`),
  `checkoutBranch`, `checkoutMatchesTarget` y `note`; nunca ejecuta el merge.
  `planTaskCleanup` enumera en
  `plan.cleanup.steps`: `worktree` (`git worktree remove`), `branch`
  (`git branch -d`), `metadata` (borrar tras `hecha`), `cola` (celda ->
  `hecha`, tras `hecha`) y `herdr-workspace` (cerrar `g360/<repo>`) solo si
  `HERDR_ENV=1`. El paso Herdr queda solo como string de plan
  (`herdr workspace close --label "g360/<repo>"`, `executed: false`): **no se
  ejecuta** en este chunk; su sintaxis se validará contra el Herdr instalado
  en runtime cuando la limpieza se implemente/ejecute. Requieren aprobación y
  quedan para chunks posteriores; `--dry-run` los muestra sin ejecutar nada y
  no escribe.
- **`--remote`:** finish remoto (Q-028c-2b). Sin `--yes` (o con `--dry-run`) imprime el PLAN remoto (0 gh, 0 escrituras). Con `--yes`: finish local (verify → commit → COLA `en revision`) y, si sale OK, publica la rama (NUNCA main/master) + PR hacia main + verify-remote + COLA `hecha` (sin borrar worktree, rama ni metadatos con PR abierto). Rechaza `--merge`/`--ff-main`/`--allow-main` y `--remote --local` (exit 2 "requiere fila propia", antes de gh/escrituras).

**Códigos de salida:**

| Código | Significado |
|--------|-------------|
| `0` | OK: finish local aplicado (`--yes`) o `--dry-run` con plan válido (incluye `sin cambios`). |
| `2` | Error de uso (`--bogus`, falta `<task-id>`), `--remote --local`, `--merge`/`--ff-main`/`--allow-main`, o error de validación/verificación/publicación (sin `--yes` ni `--dry-run`, workspace inválido, metadatos ausentes/ambiguos, worktree o rama inválidos, `AGENTS.md` sin comando de verificación, verificación fallida, COLA ausente/en estado inválido/concurrente, base no main, rama remota divergente, publicación/PR fallida). |
| `1` | Solo excepción inesperada no manejada. |

**Ejemplos:**

```bash
# Ver plan y verificación sin escribir nada
g360 task finish Q-028c-1 --dry-run --dir ../G360-ecosystem

# Aplicar (verifica, commitea y pasa COLA a "en revision")
g360 task finish Q-028c-1 --yes --dir ../G360-ecosystem

# Verificación explícita
g360 task finish Q-028c-1 --yes --verify "npm ci && npm test" --dir ../G360-ecosystem

# Finish remoto (Q-028c-2b): plan sin escribir nada (--remote sin --yes)
g360 task finish Q-028c-1 --remote --dir ../G360-ecosystem

# Finish remoto aplicado (--remote --yes): publica rama + PR hacia main + verify-remote + COLA hecha
g360 task finish Q-028c-1 --remote --yes --dir ../G360-ecosystem
```

**Salida de ejemplo (`--dry-run`):**

```text
📋 g360 task finish (dry-run)

  Repo:      g360-cli
  Tarea:     q-028c-1
  Rama:      feat/q-028c-1-task
  Worktree:  C:\...\projects\.trees\g360-cli\feat\q-028c-1-task
  Verificación: ok — npm test
  Commit:    planeado — chore(task): finish q-028c-1
  Merge:     git -C "C:\...\projects\g360-cli" merge --no-ff "feat/q-028c-1-task" (planificado, requiere aprobación)
  Push:      git -C "C:\...\projects\g360-cli" push origin "feat/q-028c-1-task" (planificado, requiere aprobación)
  Limpieza:  C:\...\projects\.trees\g360-cli\feat\q-028c-1-task, feat/q-028c-1-task, C:\...\projects\.trees\g360-cli\.tasks\q-028c-1.json, C:\...\projects\COLA.md (planificada, no ejecutada)
  COLA:      C:\...\projects\COLA.md (update -> en revision, planeada)

  ⚠️  dry-run: no se commiteó ni se escribió COLA; merge/push/limpieza solo se planifican.
```

---

### `g360 agents`

Genera (o actualiza) el `AGENTS.md` de un repo con el comando de verificación
real, derivado del stack: `package.json`, `pyproject.toml`, `uv.lock`,
`go.mod` o `Cargo.toml`.

```bash
g360 agents [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--dry-run` | Simular sin escribir |
| `--force` | Sobrescribir el `AGENTS.md` entero (pierde lo manual) |
| `--ecosystem` | Generar para todos los repos bajo `<ruta>/projects` |

El bloque generado va entre markers `<!-- g360:agents:begin -->` y
`<!-- g360:agents:end -->`: lo que escribas **afuera** de los markers se
conserva, y regenerar es idempotente.

**Ejemplo:**

```bash
g360 agents                              # en el repo actual
g360 agents ./mi-proyecto --dry-run
g360 agents --ecosystem C:\ruta\G360-ecosystem
```

Comandos que detecta por stack:

| Stack | Verificación |
|-------|--------------|
| Node + Vitest/Jest | `npm ci` + `npm test` |
| Node sin script de test | `npm run build && npm run lint` (o los que existan) |
| Python + uv | `uv sync` + `uv run pytest` |
| Python + pip | `pip install -r requirements.txt` + `pytest` |
| Go | `go build ./... && go test ./...` |
| Rust | `cargo build && cargo test` |

### `g360 models`

Resuelve el siguiente modelo valido de la fila de un rol y permite persistir
explicitamente fallos del breaker fuera del repo. Es **offline y determinista**:
no ejecuta modelos, no consulta red, no invoca subagentes y no aplica overrides.
Solo resuelve o actualiza estado.

```bash
g360 models                          -> modo resolucion/breaker (Q-036b), --role requerido
g360 models report                   -> lee el log de outcomes y agrega estadisticas (--role opcional)
g360 models --record-outcome <ok|timeout|quota|error> --latency-ms <n>
                                     -> registra un outcome de modelo y resuelve (requiere --role + --latency-ms)
g360 models --record-failure <m>     -> Q-036b (persiste fallo)
g360 models --reset                  -> Q-036b (elimina estado del rol)
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--role <rol>` | Rol a resolver. Debe existir exactamente en `model-fallbacks.json`. Requerido salvo en `report` | requerido |
| `--reason <motivo>` | Semantica de `isModelValid`. Substrings `quota`, `expirado`, `credencial` (case-insensitive) filtran candidatos; otros valores no filtran | null |
| `--state-file <ruta>` | Ruta del archivo de estado del breaker. Rutas relativas contra `cwd`; admite `~/` | `~/.g360/state/model-breaker.json` |
| `--record-failure <modelo>` | Registra el modelo como fallado para el rol (persiste modelo + familia + motivo), conserva otros roles y resuelve. Debe pertenecer a la fila del rol | — |
| `--reset` | Elimina solo el estado del rol y vuelve al primario. Idempotente; si el archivo no existe o el rol no esta, no crea ni escribe | — |
| `--exclude-family <familia>` | Familia a excluir de la resolucion (una por ocurrencia). Normaliza unica y ordenada (lowercase en ambos lados). No persiste | — |
| `--record-outcome <ok|timeout|quota|error>` | Registra un outcome de modelo en el log JSONL (default `~/.g360/logs/model-outcomes.jsonl`). Requiere --role + --latency-ms. No filtra candidatos por motivo | — |
| `--latency-ms <n>` | Latencia en ms (entero decimal seguro >= 0) para --record-outcome | — |
| `--outcomes-file <ruta>` | Ruta del archivo de outcomes JSONL. Rutas relativas contra `cwd`; admite `~/`. Solo valido con `report` o `--record-outcome` | `~/.g360/logs/model-outcomes.jsonl` |
| `--min-samples <n>` | Minimo de muestras para considerar un modelo suficiente (solo `report`) | 3 |
| `--state-summary` | Incluye resumen de estado (failedModels/failedFamilies) en el resultado. No valido con `report`; no se emite en errores | false |
| `--json` | Salida JSON pura en stdout, tambien en errores de dominio manejados; diagnosticos humanos a stderr | false |

--- `report` (lectura del log de outcomes)

`g360 models report [--role <rol>] [--min-samples <n>] [--outcomes-file <ruta>] [--json]`

Lee **solo** el archivo activo de outcomes (`--outcomes-file` o `~/.g360/logs/model-outcomes.jsonl`) y agrega estadisticas por rol/modelo. Es read-only: nunca crea ni escribe el archivo de outcomes.

- `--role`: opcional. Si se pasa, se valida exactamente contra `model-fallbacks.json` (`INVALID_ROLE` exit 2 si no existe) y filtra a ese rol. El reporte incluye solo roles presentes en lineas validas del log (puede no estar en el catalogo si no se filtra).
- `--min-samples`: entero >= 0 (default 3). Modelos con `attempts < min_samples` marcan `insufficientData=true` y `rank=null`.
- `--json`: salida JSON pura. Determinista: mismo log => mismo documento.

**Documento JSON de `report`:**

```json
{"minSamples":n,"roles":[{"role":,"models":[{"model","family","attempts","ok","fail","failedRate","latencyMs":{"p50","p95"},"samples","insufficientData","rank":n|null}]}]}
```

- `attempts = ok + fail` (fail = timeout + quota + error). `failedRate = fail/attempts`.
- `p50`/`p95`: percentil nearest-rank (`ceil(p*n)-1`) sobre las latencias; SIEMPRE numero cuando `attempts>=1`.
- `rank`: 1-based sobre elegibles (failedRate asc, p50 asc, p95 asc, model asc); solo es sugerencia, no toca el catalogo.
- `insufficientData` antes que elegibles en el orden de salida.
- Sin datos, log ausente, ilegible (EACCES/ENOTDIR) o sin lineas validas => `{"minSamples":n,"roles":[]}`, exit 0 (F-01).

**Texto humano de `report`:** una linea por modelo
`rol modelo attempts=n ok=n fail=n failedRate=x p50=n p95=n samples=n insufficientData=true|false rank=n`;
sin datos imprime `Sin outcomes para reportar.`

-- `--record-outcome` (mutante de outcomes)

`g360 models --record-outcome <ok|timeout|quota|error> --latency-ms <n> [--role <rol>] [--reason <motivo>] [--state-file <ruta>] [--exclude-family <familia>] [--state-summary] [--json] --outcomes-file <ruta>`

- Requiere `--role` + `--latency-ms` (entero decimal seguro >= 0). `--reason`: se trimea; vacio o >1000 caracteres => `USAGE` exit 2.
- `--record-outcome` **NO filtra candidatos** por motivo (F-06): se resuelve con la fila completa.
- Resuelve el candidato con las reglas Q-036b (breaker/exclusiones). Si resuelve, **apende** exactamente una linea al log de outcomes y devuelve el doc Q-036b (con `reason` trimeado en el doc). Si agota o falla la resolucion, **no escribe** outcome y conserva el exit/error del breaker. Nunca modifica el breaker.
- El outcome se atribuye a la resolucion del momento del registro (pinning por `--model` es deuda declarada; ver F-02).

--- Formato del log de outcomes (JSONL)

Archivo activo: `~/.g360/logs/model-outcomes.jsonl` (sobreescribible con `--outcomes-file`; `~/` = `os.homedir()`; relativas contra `cwd`).
Una linea por invocación, UTF-8, newline final, orden fijo de campos:
`{"ts":ISO-8601 UTC,"role":string,"model":string,"outcome":"ok|timeout|quota|error","latencyMs":number,"reason":string|null}`
con `ts = new Date(nowMs).toISOString()`. La línea JSON completa pasa por `redactToken` antes de escribir (evita filtrar tokens si `reason`/`role` los contienen).

**Rotacion:** reusa `appendAuditLog`/`assertActiveNotSymlink` de `src/lib/hygiene/maintenance.js` con prefijo `model-outcomes`, patron `model-outcomes-<ts>-<pid>-<rand>.jsonl`, rotar por 7d/20MB, guarda la linea >20MB como en `audit.js`, purga solo rotados del prefijo `model-outcomes` >7d; sin lock/purga nuevos. `report` lee SOLO el archivo activo. Escritura best-effort: si falla el append (EACCES/ENOTDIR/binario), se emite a stderr `warning: no se pudo registrar el outcome (<basename>): <mensaje redactado>` (sin rutas absolutas, redactado con `redactToken`), stdout no se contamina y el exit no cambia (F-05). Activo symlink => se rechaza la escritura.

-- `--state-summary`

Aditivo en modos no-report. Refleja el estado resultante de la operacion (post-escritura en `--record-failure`/`--reset`/`--record-outcome`; estado actual en modo puro y en `report`). JSON: `stateSummary:{failedModels:[],failedFamilies:[]}` al final del doc de exito. Texto: añade segunda linea `state-summary failedModels=[...] failedFamilies=[...]`. No se emite en errores. Incompatible con `report`.

**Desambiguacion (F-08):** `g360 models report` lee el log JSONL de outcomes de modelos. El comando independiente `g360 report <input>` (documentado aparte) genera un reporte HTML a partir de un CSV/JSON tabular. Son comandos distintos.

**Ejemplos:**

```bash
# Resolver primario de architect (modo puro, no escribe)
g360 models --role architect --json

# Registrar fallo del primario por quota y resolver el siguiente
g360 models --role architect --reason quota --record-failure nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none --json

# Resetear solo el rol architect y volver al primario
g360 models --role architect --reset --json

# Excluir una familia (sin persistir)
g360 models --role architect --exclude-family nemotron-3.5-super-vl-120b-a12b --json

# Registrar outcome OK del modelo resuelto y apender al log
g360 models --role architect --record-outcome ok --latency-ms 1200 --outcomes-file ./o.jsonl --json

# Leer el log y agregar estadisticas (JSON determinista)
g360 models report --json --outcomes-file ./o.jsonl

# Reporte con resumen de estado (post-operacion)
g360 models --role architect --record-failure <modelo> --state-summary --json
```

**Resolucion y breaker:**

- Fuente: `normalizeFallbacks` => rol: `[primary, ...fallbacks]`. El catalogo no se modifica.
- Se recorre desde la posicion 0; no se usa ni muta el `modelHistory`. Resolucion pura: misma entrada => mismo resultado.
- Se salta si el ID esta en `failedModels`, si su `extractFamily` esta en `failedFamilies`, si `isModelValid(model, reason)` es falso, o si la familia esta en `excludedFamilies`.
- Se devuelve el primero no saltado con `position` 0-based sobre la fila original. Si ninguno, se agota.
- Motivo compuesto (F-07): `isModelValid` matchea substrings independientes (`quota`, `expirado`, `credencial`). Un motivo como `"quota expirada"` incluye `quota` pero NO `expirado` (por la `"a"`), por lo que solo se aplica la regla de quota (se saltan los modelos `#none`); no se aplica la regla de expirado.

**Estado canonico (JSON UTF-8, newline final):**

```json
{"version":1,"roles":{"<rol>":{"failedModels":[string],"failedFamilies":[string],"reasons":{"<modelo>":string|null}}}}
```

- `reasons` solo claves de `failedModels`; `null` = sin `--reason`. Sin timestamps ni contadores ni cursores.
- `--record-failure` agrega ID + `extractFamily(modelo)`; re-registrar actualiza el motivo. Arrays ordenados sin duplicados; roles por clave.
- Campos/versiones desconocidos => estado invalido. Archivo ausente => estado vacio.
- Escritura atomica: crear padre solo en modos mutantes; archivo temporal hermano con `wx`; forma canonica; renombrar sobre destino; limpiar temporal ante fallo; rechazar destino simbolico/no regular y componentes simbolicos del path (F-04).

--- Q-038: catálogo de modelos/proveedores

`g360 models` sigue siendo **offline y determinista**: no ejecuta modelos, no consulta red, no invoca subagentes y no aplica overrides. El catálogo de modelos base se distribuye versionado en
`src/assets/config/model-catalog.snapshot.json` (origen: `opencode models`, 1030 ids, 8 proveedores) y se regenera con `npm run models:refresh`, que es **mantenimiento manual del repo con red** y
nunca forma parte de `npm test`. Los gates `model-fallbacks-schema`, `model-equivalences-schema`, `modelos-doc-sync` y `model-catalog-snapshot` validan que `model-fallbacks.json` y
`model-equivalences.json` solo usen ids presentes en el snapshot y que `model-equivalences.json` sea mirror 1:1 de `model-fallbacks.json` por rol. Ver `docs/models-providers.md`.

**Modo puro** (sin `--record-failure` ni `--reset`): nunca crea directorios ni escribe estado, incluso si agota.

**Exit codes:** `0` resuelto / `2` uso o valor invalido / `3` fila agotada / `1` estado corrupto o I-O inesperado.

**Salida JSON de exito** (orden fijo):

```json
{"role","model","family","position","exhausted":false,"reason":string|null,"excludedFamilies":string[]}
```

**Salida JSON agotado:** `model`/`family`/`position` = `null`, `exhausted=true`, exit 3.

**Salida JSON de error** (F-06): campos base con `position=null`, `exhausted=false`, `error:{code,message}`; `role` = rol recibido si hubo; `model` = valor de `--record-failure` recibido si hubo (o `null`). Codigos: `USAGE`, `INVALID_ROLE`, `INVALID_MODEL`, `STATE_INVALID`, `STATE_IO`, `UNEXPECTED`.

**Texto humano:** una linea `rol modelo familia posicion`; el agotamiento se explica.

**Ejemplos:**

```bash
# Resolver primario de architect (modo puro, no escribe)
g360 models --role architect --json

# Registrar fallo del primario por quota y resolver el siguiente
g360 models --role architect --reason quota --record-failure nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none --json

# Resetear solo el rol architect y volver al primario
g360 models --role architect --reset --json

# Excluir una familia (sin persistir)
g360 models --role architect --exclude-family nemotron-3.5-super-vl-120b-a12b --json
```

---

### `g360 clean`

Limpia código muerto, duplicados y archivos huérfanos del proyecto.

```bash
g360 clean [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--dry-run` | Previsualizar archivos |
| `--force` | Omitir confirmación |
| `--dead` | Eliminar archivos muertos/descontinuados |
| `--duplicates` | Eliminar archivos duplicados |
| `--orphans` | Eliminar archivos huérfanos (sin referencias) |
| `--organize` | Mostrar archivos descolocados |
| `--all` | Ejecutar todas las verificaciones |

**Ejemplos:**

```bash
# Preview de limpieza completa
g360 clean --dry-run --all

# Solo archivos muertos
g360 clean --dead --force

# Solo duplicados
g360 clean --duplicates --force

# Verificar huérfanos (sin eliminar)
g360 clean --orphans --dry-run
```

---

### `g360 health`

Verifica el estado del sistema.

```bash
g360 health [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--verbose` | Info detallada |

**Ejemplo:**

```bash
g360 health
g360 health --verbose
```

---

### `g360 update`

Actualiza g360-cli a la última versión.

```bash
g360 update [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--check` | Solo verificar sin actualizar |

**Ejemplo:**

```bash
# Verificar nueva versión
g360 update --check

# Actualizar
g360 update
```

---

### `g360 config`

Visualiza o modifica la configuración de g360-cli.

```bash
g360 config [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--list` | Listar todas las opciones de configuración |
| `--get <key>` | Obtener valor de una configuración |
| `--set <key=value>` | Establecer un valor de configuración |

**Ejemplos:**

```bash
# Listar configuración disponible
g360 config --list

# Verificar skill actual
g360 config --get skill
```

---

### `g360 setup`

Instala la configuración global del sistema multiagente G360 en tu máquina.

```bash
g360 setup [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--platform <platform>` | Plataforma: opencode, kilo, cline, all | `all` |
| `--reset` | Reinstala si ya existe config (omitido si no hay previa) | `false` |
| `--dry-run` | Previsualizar sin escribir | `false` |
| `--keep-config` | Merge seguro: conserva la config de máquina (model, small_model, provider, apiKeys, prompts custom, permisos extras, instrucciones, mcp, etc.) y solo actualiza las claves gestionadas por el harness (`agents` en opencode, `agent['g360-*']` en kilo). Modo por defecto. | `true` (implícito) |
| `--force-config` | Overwrite total: escribe `DEFAULT_OPENCODE_CONFIG` / `DEFAULT_KILO_CONFIG` completos, pisando toda la config de máquina. | `false` |
| `--model <model>` | Modelo default (reconocido por CLI, sin efecto hasta implementación futura) | `free` |

**Combinación de flags:** sin flags (o `--keep-config`) activa el merge seguro; `--force-config` activa el overwrite total. Si se pasan ambos, `g360 setup` falla con un error claro (son mutuamente excluyentes).

> Nota: al reescribir `kilo.jsonc` en modo merge se vuelca como JSON (se pierden comentarios JSONC y el formato original); el merge es semántico, no textual.

**Ejemplos:**

```bash
# Instalar todo (OpenCode + Kilo + Cline)
g360 setup

# Solo OpenCode
g360 setup --platform opencode

# Forzar reinstall
g360 setup --platform all --reset

# Preview sin escribir
g360 setup --dry-run

# Usar modelo pago
g360 setup --model paid
```

**Qué instala:**

| Plataforma | Archivos |
|---|---|
| OpenCode | `~/.config/opencode/opencode.json`, `agents/*.md`, `skills/orchestrate/SKILL.md` |
| Kilo | `~/.config/kilo/kilo.jsonc` (shape V1) |
| Cline | `~/.agents/goldfish.ps1` |
| Docs | `~/.agents/HANDOFF.md`, `~/.agents/MULTIAGENTE.md` |

**Además:** antes de escribir, `setup` crea un backup en `~/.backup/<fecha>/`,
y al terminar genera `~/.agents/.manifest.json` (hashes SHA-256 de los archivos
instalados) para verificar integridad con `g360 audit --agents`.

**Verificación:**

```bash
opencode api get /api/agent    # OpenCode
kilo agent list                 # Kilo
g360 audit --agents             # Integridad de prompts instalados
```

> Nota: `--model` es un flag reconocido por la CLI pero actualmente no tiene efecto (dummy). Se acepta con valor `free`/`paid` pero no influye en la instalación. Pendiente de implementar en una versión futura.

---

---

### `g360 scan`

Escanea un directorio para detectar archivos ERP válidos (.xls, .xlsx, .csv).

```bash
g360 scan <directorio> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-r, --recursive` | Buscar recursivamente | `true` |
| `--min-score <n>` | Puntuación mínima de coincidencia | `10` |

**Ejemplos:**

```bash
# Escanear directorio actual
g360 scan .

# Escanear recursivamente con puntuación mínima
g360 scan ./data --min-score 20

# Solo directorio actual (sin recursión)
g360 scan ./exports --no-recursive
```

---

### `g360 validate`

Valida archivos ERP (.xls, .xlsx, .csv) sin procesar completamente.

```bash
g360 validate <archivos...> [opciones]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `-r, --recursive` | Buscar recursivamente en directorios |

**Ejemplos:**

```bash
# Validar un archivo
g360 validate factura.xlsx

# Validar múltiples archivos
g360 validate *.xlsx *.xls

# Validar todos los archivos ERP en un directorio
g360 validate ./exports --recursive
```

---

### `g360 ingest`

Procesa archivos ERP y genera un CSV maestro normalizado.

```bash
g360 ingest <input> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `-o, --output <archivo>` | Ruta de salida CSV | `maestro_ventas_crm.csv` |

**Archivos de entrada soportados:** `.xls`, `.xlsx`, `.csv`

**Ejemplos:**

```bash
# Procesar un archivo Excel
g360 ingest ventas_sap.xlsx

# Procesar directorio completo
g360 ingest ./exports/ -o consolidado.csv

# Procesar con nombre de salida personalizado
g360 ingest reporte.xlsx -o mi_reporte.csv
```

---


## Comandos de Ecosistema G360

### `g360 addon`

Gestión de addons y paquetes de desarrollo.

```bash
g360 addon <comando> [paquete] [opciones]
```

**Comandos:**
- `install <package>` - Instala un addon (core o dev-tool)
- `list` - Lista addons instalados
- `remove <package>` - Desinstala un addon

**Opciones:**
| Opción | Descripción |
|--------|-------------|
| `-p, --path <ruta>` | Ruta destino (default: `.`) |
| `--dry-run` | Previsualizar cambios |
| `--force` | Forzar reinstalación/remoción |

**Ejemplos:**
```bash
# Instalar paquete de diseño (core)
g360 addon install @google/design.md

# Instalar kit de testing (dev)
g360 addon install @g360/testing

# Listar addons
g360 addon list

# Remover addon
g360 addon remove @google/design.md
```

**Registro de addons:**
- 🧪��›ï¸ Core Dev: Van a `dependencies` (producción)
- 🧪��› ï¸ Dev Tools: Van a `devDependencies` (desarrollo)

---

### `g360 docs`

Genera o actualiza la documentación del proyecto.

```bash
g360 docs [level] [opciones]
```

**Niveles:**

| Nivel | Archivo generado | Descripción |
|---|---|---|
| `readme` (default) | `README.md` | Logo, diagrama Mermaid, quick start, identidad, firma |
| `architecture` | `ARCHITECTURE.md` | Diagrama de arquitectura general + flujo de datos |
| `business-rules` | `BUSINESS_RULES.md` | Reglas de negocio (solo Python con commercial_engine) |
| `dependencies` | `docs/generated/dependencies.mmd` | Dependencias entre módulos |
| `classes` | `docs/generated/classes.mmd` | Relaciones entre clases e interfaces |
| `code-graph` | `docs/generated/code_graph.mmd` | Grafo de código (proyectos grandes) |
| `all` | Todos los anteriores | Todos los niveles aplicables |

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--level <nivel>` | Nivel de documentación | `readme` |
| `--project <ruta>` | Ruta del proyecto | `.` |
| `--dry-run` | Previsualizar sin escribir | `false` |

**Ejemplos:**

```bash
# Generar README con diagrama
g360 docs

# Generar toda la documentación
g360 docs --level all

# Generar BUSINESS_RULES para un proyecto Python
g360 docs --level business-rules --project ./mi-proyecto

# Previsualizar sin escribir
g360 docs --level all --dry-run
```

---

### `g360 lint`

Revisa la consistencia de nomenclatura, detecta funciones duplicadas y verifica la sintaxis del proyecto.

```bash
g360 lint [level] [opciones]
```

**Niveles:**

| Nivel | Qué revisa |
|---|---|
| `naming` | Nomenclatura de funciones, clases, variables y archivos |
| `duplicates` | Funciones duplicadas con nombres iguales o diferentes |
| `syntax` | Errores de sintaxis en archivos JS y Python |
| `structure` | Archivos faltantes (README.md, skill.json, manifest) |
| `design` | Colores literales fuera de tokens y `px` mágicos no envueltos en `var(--g360-*)` (ver `AGENTS-UIUX.md`) |
| `all` (default) | Todas las anteriores |

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--level <nivel>` | Nivel de lint | `all` |
| `--project <ruta>` | Ruta del proyecto | `.` |
| `--strict` | Falla también con hallazgos importantes (nivel `design`) | `false` |

**Ejemplos:**

```bash
# Revisar todo el proyecto
g360 lint

# Solo revisar nomenclatura
g360 lint --level naming

# Lint de diseño sin failar por importantes
g360 lint --level design

# Lint de diseño estricto (críticos + importantes)
g360 lint --level design --strict

# Revisar un proyecto específico
g360 lint --project ./mi-proyecto
```

**Puntaje:** `g360 lint` asigna un puntaje de 0 a 100 basado en la cantidad de hallazgos.

**Exit codes:** `0` OK / `1` hallazgos críticos de diseño (y importantes con `--strict`) / `2` error de herramienta.

Detalle de reglas y allowlist (`design-lint.allow` sin wildcards): ver [`AGENTS-UIUX.md`](../AGENTS-UIUX.md).

---

### `g360 tokens --check`

Verifica que los archivos de tokens emitidos (`g360-tokens.css`, `g360_tokens.py`, `tokens.go`, `theme.rs`, `g360-tokens.json`) estén sincronizados con la configuración efectiva del proyecto, sin escribir nada.

```bash
g360 tokens --check [--project <ruta>] [--json]
```

**Opciones:**

| Opción | Descripción |
|--------|-------------|
| `--project <ruta>` | Ruta del proyecto (default: `.`) |
| `--json` | Salida en JSON (para CI) |

**Exit codes:** `0` sincronizados / `1` drift (lista los roles que difieren) / `2` error de resolución de configuración.

Los repos con artefactos de tokens v1 darán drift hasta migrar a v2 (documentado en `CHANGELOG.md`). Detalle del contrato v2: ver [`AGENTS-UIUX.md`](../AGENTS-UIUX.md).

---


### `g360 review`

Revisa la UI del proyecto: tokens de diseño, jerarquía tipográfica y componentes esenciales. Detecta el framework (Flet, React, Solid, Svelte, Lit, Vue, CustomTkinter) y la paleta desde `skill.json`.

```bash
g360 review [level] [opciones]
```

**Niveles:**

| Nivel | Qué revisa |
|---|---|
| `tokens` | Colores hardcodeados vs paleta de `skill.json`, `rgb()` literales, colores fuera de paleta |
| `hierarchy` | Múltiples `<h1>`, saltos de nivel (H1â†’H3), tamaños fuera de escala 10-64, más de 6 pasos tipográficos |
| `components` | 8 esenciales (header, KPI, tabla, drop-zone, loading, firma, export, búsqueda) + antipatrones (sin loading, errores silenciosos, `print`/`console.log` en UI, archivos >400 líneas) |
| `all` (default) | Todas las anteriores |

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--project <ruta>` | Ruta del proyecto | `.` |
| `--json` | Salida JSON (para agentes) | `false` |

**Ejemplos:**

```bash
# Revisar todo el proyecto
g360 review

# Solo paleta de colores
g360 review tokens

# Salida JSON para un agente
g360 review --json --project ./mi-app
```

**Puntaje:** `g360 review` asigna un puntaje de 0 a 100. Objetivo: >= 90 antes de presentar.

---

### `g360 pptx`

Genera manuales y presentaciones en PowerPoint (.pptx) desde una app G360. Detecta automáticamente el framework (Flet, SvelteKit, Lit, React, Vue), los módulos UI, las capacidades (PWA, Supabase, Excel, búsqueda) y el tema de marca. El archivo se genera **dentro del propio repo de la app**, independiente para cada proyecto.

```bash
g360 pptx [ruta] [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--mode <tipo>` | Modo de generacion (`manual`, `demo`, `onboarding`) | `manual` |
| `--theme <nombre>` | Tema de marca (`g360`, `cipsa`, `corporate`) | auto-detectado desde `skill.json` |
| `--out <archivo>` | Ruta del archivo de salida | `{repo}/{app-name}-manual.pptx` |
| `--dry-run` | Solo muestra outline sin generar | `false` |

**Modos:**

| Modo | Proposito | Formato |
|------|-----------|---------|
| `manual` | Documentacion de usuario | 16:9 (compartir/imprimir) |
| `demo` | Presentaciones comerciales | 16:9 (proyector/screens) |
| `onboarding` | Guia de inicio rapido | 16:9 |

**Detección automática por framework:**

| Framework | Módulos UI | Capacidad |
|-----------|-----------|-----------|
| Flet | `src/ui/*.py` + `src/ui/modals/` | desde `src/app.py` (auto-refresh, search, export) |
| SvelteKit | `src/routes/**/+page.svelte` (incluye subrutas dinámicas) | desde `package.json` |
| Lit / React / Vue | `src/components/*.js\|ts` | desde `package.json` (supabase, PWA, exceljs, charts, tailwind) |

**Ejemplos:**

```bash
# Generar manual dentro del repo de la app (theme auto-detectado)
g360 pptx ../g360-ventas-pulse

# Manual para app CIPSA (auto-detectado desde skill.json)
g360 pptx ../mi-app --mode manual

# Solo preview del outline
g360 pptx . --dry-run

# Presentacion 16:9 con tema corporate
g360 pptx . --mode demo --theme corporate --out demo.pptx
```

**Estructura generada (16:9 widescreen 13.33x7.5in):**

| # | Slide | Contenido |
|---|-------|-----------|
| 1 | Portada | Nombre + descripcion + tagline + version + logo |
| 2 | ¿Que es? | Descripcion + tarjetas usuario/tecnico + capacidades |
| 3 | Modulos | Tabla de modulos + capturas laterales |
| 4 | Flujo de trabajo | Pasos numerados + capturas |
| 5-N | Features | Una por modulo UI detectado |
| N+1 | Flujos | Modals y workflows (PWA, busqueda en web) |
| N+2 | Arquitectura | Diagrama por capas |
| N+3 | Buenas practicas | Checklist de uso |
| N+4 | Limites conocidos | Solo si el proyecto define `limits` |
| N+5 | Resumen | Sintesis final |

**Screenshots:**

Colocar imagenes en `assets/screenshots/` para inclusion automatica con encaje proporcional (nunca distorsiona):
- `dashboard.png` — vista principal
- `kpi-card.png`, `modal-export.png` — componentes relevantes

Si no hay screenshots, se generan placeholders-guia ("CAPTURA PENDIENTE") que indican que capturar y donde guardarlo.

**Temas disponibles** (design tokens unificados en `design-tokens.js`):

- **`g360`**: Esmeralda `#10B981` sobre slate (default)
- **`cipsa`**: Verde corporativo `#008F5D`, logo CIPSA
- **`corporate`**: Azul marino `#1E40AF`, neutral para apps sin marca

---

### `g360 slides`

Genera un archivo HTML autocontenido, responsive y offline (CSS + JS inline, sin CDN) a partir de un `.deck.md` del ecosistema G360.

```bash
g360 slides <deck.md> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `--out <ruta>` | Ruta del HTML de salida | `<dir>/<base>.slides.html` |
| `--out -` | Escribe el HTML puro a stdout | - |
| `--title <texto>` | Título del documento | frontmatter `deck`/`title` |
| `--theme <nombre>` | Tema: `g360` | nombre de `g360-skills.json` | `cipsa` | auto-detectado |
| `--no-brand` | Sin firma/logo ni paleta de marca | `false` |
| `--no-inline-images` | Imágenes por ruta relativa en vez de base64 | `false` |
| `--json` | Resumen JSON `{out, slides, warnings}` a stdout | `false` |
| `--strict` | Cualquier warning => exit 1 | `false` |
| `--dry-run` | Parsea y reporta sin escribir | `false` |

**Códigos de salida:** `0` ok · `1` ejecución (con `--strict`) · `2` uso (archivo inexistente, extensión inválida, formato no reconocido, `--out` no escribible).

**Mutex:** `--json` con `--out -` y `--dry-run` con `--out -` salen con código `2`.

**Formato `.deck.md` (dialecto A v1):**

| Elemento | Sintaxis |
|----------|----------|
| Frontmatter | `---` ... `---` con pares `clave: valor` (`deck`, `title`, `theme`, `date`, `author`, `brand`, `audience`, `register`, `structure`, `motif`) |
| Separador de slide | `## Slide N` (el orden real es de aparición; se reenumera) |
| Layout | `layout: title\|statement\|title-content\|section\|two-column\|composed` |
| Canvas | `Canvas: ink\|paper\|accent` |
| Título / subtítulo | `Title:` / `Subtitle:` |
| Statement | `Statement:` (frase grande, layout statement) |
| Cuerpo | `Body:` con `- ítem` (lista) o párrafo libre |
| Brief / Notes | `Brief:` / `Notes:` (panel oculto, toggle N) |
| Imagen | `Image: ruta\|alt` (relativa al deck) |
| Bloques | `Block: card-grid\|process\|stat-row\|table\|comparison\|icon-list\|timeline\|freeform` |
| Filas de bloque | `celda1 \| celda2 [\| celda3]`; `!` marca celda; `->` o `↓` = flecha vertical |
| Dos columnas | `Left:` / `Right:` (solo `two-column`) |

**Ejemplos:**

```bash
# HTML junto al deck (default)
g360 slides mi-deck.deck.md

# Salida a stdout (HTML puro)
g360 slides mi-deck.deck.md --out -

# Con tema y modo estricto
g360 slides mi-deck.deck.md --theme cipsa --strict

# Resumen JSON sin escribir archivo
g360 slides mi-deck.deck.md --dry-run --json
```

> Seguridad: las imágenes se confinan al directorio del deck (se rechazan rutas absolutas, `..` y symlinks que escapen), el MIME se detecta por magic bytes, SVG no se embebe en v1 y los límites son 2 MB por imagen / 6 MB totales. Todo el contenido del deck se escapa (sin `<a>`, sin `eval`, sin URLs ejecutables).

### `g360 report` — CSV/JSON tabular a HTML vivo autocontenido

Convierte un archivo CSV (RFC-4180) o JSON tabular en **UN archivo HTML autocontenido, interactivo en cliente y offline** (CSS y JS inline, payload JSON embebido, sin CDN, sin `fetch`, sin `eval`/`new Function`), con filtros automáticos, búsqueda global, orden por clic en encabezados, paginación, export CSV cliente, impresión limitada a 1000 filas y firma G360. Tokens v2 light/dark con contraste AA.

```bash
g360 report <input> [opciones]
```

**Opciones:**

| Opción | Descripción | Valor por defecto |
|--------|-------------|-------------------|
| `<input>` | Archivo CSV/JSON tabular (obligatorio) | — |
| `-o, --out <ruta\|->` | Ruta de salida HTML; `-` = stdout | `<dir input>/<base>.report.html` |
| `--title <texto>` | Título del reporte | base sin extensión |
| `--kpi <col>` | Columna KPI numérica (repetible; reemplaza selección default) | primeras 4 numéricas |
| `--sort <col[:asc\|desc]>` | Columna y dirección de orden inicial | null |
| `--page-size <N>` | Filas por página (5..200) | 25 |
| `--delimiter <,\|;\|tab>` | Delimitador CSV | detección automática |
| `--encoding <utf8\|latin1>` | Codificación de entrada | utf8 |
| `--strict` | Cualquier aviso → exit 1 | false |
| `--json` | Resumen JSON en stdout | false |
| `--dry-run` | Parsear y reportar sin escribir | false |

**Ejemplos:**

```bash
# Reporte por defecto: genera ventas.report.html junto al CSV
g360 report ventas.csv

# Resumen JSON (el archivo se escribe igual)
g360 report ventas.csv --json --out reporte.html

# Orden inicial descendente por la columna "monto"
g360 report ventas.csv --sort monto:desc --out reporte.html

# Modo estricto: falla si hay avisos de calidad (irregular_rows, mixed_column, unsafe_number)
g360 report ventas.csv --strict

# HTML completo a stdout (sin escribir archivo)
g360 report ventas.csv --out -
```

**Límites y exit codes:** `0` ok · `1` datos (CSV/JSON inválido, sin filas, columna de KPI/sort inexistente o no numérica, `--strict` con avisos) · `2` uso, input inexistente/ilegible, límites (50 000 filas / 8 MB payload embebido) o escritura. Errores a stderr `error: ...`; avisos a stderr `aviso: <code>: <detalle>`. XLSX no es entrada directa: usa `g360 ingest` → CSV y luego `g360 report`.

> Ver detalle completo: [`docs/report-format.md`](./report-format.md).

---

## Formatos relacionados

- [report-format.md](./report-format.md): especificación del formato de reportes HTML (`g360 report`).
- [slides-format.md](./slides-format.md): especificación del formato de diapositivas (`g360 slides`).

