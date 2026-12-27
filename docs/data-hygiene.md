# Contrato de higiene de datos de appdata (apps G360)

**Alcance:** higiene de los **datos de aplicación** que las apps G360 escriben bajo
`%APPDATA%\G360\<app>` y `%LOCALAPPDATA%\G360\<app>` (Windows), plus el directorio
global de tooling `~/.g360` (y los allowlist de OpenCode/Kilo). **No** es higiene de
repositorios ni de working trees de git (ver `docs/archive/HYGIENE-AUDIT.md` y
`docs/limpieza-2.6.md`).

## 1. Roles y raíces (Windows)

| Rol | Raíz real | Bajo sandbox `--root` |
|-----|-----------|-----------------------|
| `config` | `%APPDATA%\G360\<app>` | `<root>/roaming-appdata/G360/<app>` |
| `state` | `%LOCALAPPDATA%\G360\<app>\state` | `<root>/local-appdata/G360/<app>/state` |
| `cache` | `%LOCALAPPDATA%\G360\<app>\cache` | `<root>/local-appdata/G360/<app>/cache` |
| `logs` | `%LOCALAPPDATA%\G360\<app>\logs` | `<root>/local-appdata/G360/<app>/logs` |
| `tmp` | `%LOCALAPPDATA%\G360\<app>\tmp` | `<root>/local-appdata/G360/<app>/tmp` |
| `data` | `%LOCALAPPDATA%\G360\<app>\data` | `<root>/local-appdata/G360/<app>/data` |
| `global-tooling` | allowlist literal (ver §2) | `<root>/home/{.agents,.g360,.config/opencode,.config/kilo}` |

- `config` vive en roaming (`APPDATA`); `state/cache/logs/tmp/data` en local (`LOCALAPPDATA`).
- `tmp` es solo `<app>\tmp`. **No** se incluye el `temp` global del sistema en `raices` (solo el tmp de cada app).
- `os.homedir()` solo se usa para las 4 raíces allowlist de `global-tooling`. Nunca para barrer el perfil.
- Prohibido `%USERPROFILE%` como raíz: no se recorre ni se barre. Si falta `APPDATA`/`LOCALAPPDATA`, la raíz no disponible (`null`), sin finding (F-01).

## 2. global-tooling (allowlist literal, nunca barrido automático)

Raíces allowlist (vía `os.homedir()`):

- `~/.agents`
- `~/.config/opencode`
- `~/.config/kilo`
- `~/.g360`

La entrada sintética `g360/global-tooling` (kind `global-tooling`) **siempre existe** en el inventario con esas 4 raíces, y lleva el finding `NOMBRE_RESERVADO` (estado `hallazgos`) si el directorio físico `G360\global-tooling` existe. El directorio físico `G360\global-tooling` **no** se agrega como app.

## 3. ID estable de app

Formato: `g360/<app>`. El vendor es siempre `g360` (los directorios bajo `G360` tienen vendor `g360`, app = nombre del directorio).

- ID en minúsculas.
- Slug por segmento: `^[a-z0-9][a-z0-9._-]*$` (no vacío, sin `..`, sin separadores de ruta).
- Nombres reservados de Windows (case-insensitive) inválidos: `CON`, `PRN`, `AUX`, `NUL`, `COM1`..`COM9`, `LPT1`..`LPT9`.
- La versión nunca forma parte del ID ni del path.
- Directorio descubierto con nombre inválido → app `estado:"error"` + finding `NOMBRE_INVALIDO` (no crashea) (F-04).
- `global-tooling` es nombre reservado (F-03): el dir físico `G360\global-tooling` NO se agrega como app.

## 4. TTL y topes (por app y rol)

| Rol | TTL | Tope |
|-----|-----|------|
| `cache` | 30 días | 200 MB |
| `logs` | 7 días | 20 MB |
| `tmp` | huérfanos > 24 h (mtime) | — (topes por app/rol aplican si se define) |

- Vencido ⇔ `now - mtimeMs > TTL` (estricto `>`). Exactamente 30d/7d/24h **no** vence (F-07).
- "Último uso" = máximo `mtimeMs` de archivos regulares (no `atime`).
- Archivo vencido por TTL es candidato aunque no exceda el tope.
- Si excede el tope sin vencidos suficientes: elegir archivos regulares más antiguos (oldest-first) hasta `total ≤ tope` o sin candidatos (best-effort).
- `edadDias = max(0, (now - mtime) / un día)`. mtime futuro es inválido: no borra.
- El sweep **no borra ni renombra directorios** (solo archivos regulares; subdirectorios vacíos quedan).
- Recursivo dentro del directorio del rol; no desciende symlinks/junctions (`lstat.isSymbolicLink()`).
- Nunca toca `config`/`state`/`data`/`global-tooling`.

## 5. Reglas de seguridad

- Solo se borran archivos regulares dentro de un rol permitido.
- Revalidación pre-unlink: rol/tipo/size/mtime planificados; si cambió, se omite (error parcial continúa, no aborta).
- TOCTOU residual documentado: entre el plan y el unlink un proceso externo puede modificar el archivo.
- Sizes de `global-tooling` best-effort (reparse/OneDrive pueden reportar 0; nunca se borran).
- Read-only absoluto para `g360 appdata audit`: solo `lstat`/`readdir`, sin unlink/rename/mkdir/append/git/red, sin red.

## 6. Estados de app

Precedencia: `error` > `hallazgos` > `ok` (F-18).

- `ok`: sin hallazgos ni errores.
- `hallazgos`: al menos un finding, ningún error.
- `error`: lectura incompleta o raíz existente pero inleíble (`RAIZ_NO_DISPONIBLE`), `LECTURA_ERROR`, `NOMBRE_INVALIDO`, etc.

## 7. Hallazgos (findings)

Códigos: `CACHE_TTL`, `CACHE_TOPE`, `LOGS_TTL`, `LOGS_TOPE`, `TMP_HUERFANO`, `RAIZ_NO_DISPONIBLE`, `LECTURA_ERROR`, `NOMBRE_INVALIDO`, `NOMBRE_RESERVADO`.

Cada finding: `{ codigo, severidad, mensaje, ruta?, rol?, tamanoBytes?, edadDias?, app? }`. `app` es el id de la app a la que pertenece; los findings de raíz ilegible llevan `app: null`.

`findings` es la unión ordenada de los hallazgos de cada app **más** un finding top-level por cada raíz existente pero inleíble (`RAIZ_NO_DISPONIBLE`, con `app: null` y `ruta` de la raíz). `resumen.erroresRaiz` cuenta cuántas raíces estuvieron ilegibles.

`doc.error`, cuando existe, es `{ codigo: 'RAIZ_NO_DISPONIBLE', mensaje: ... }` (se combina o se toma el primero).

## 8. Rotación de `push-api-audit.jsonl`

Archivo activo: `~/.g360/logs/push-api-audit.jsonl` (resoluble por `--audit-file` en `push-api`).

- Antes de cada append: si el activo superó 7 días (`now - mtime > 7d`, estricto) **o** `tamaño_activo + bytes_línea > 20 MB` → rotar el activo a un hermano con patrón `push-api-audit-<ts>-<pid>-<rand>.jsonl` (mismo directorio).
- Luego append al activo. Si la línea > 20 MB: se apende igual (tope best-effort, sin loop).
- Lock atómico: `openSync('<file>.lock', 'wx')` con contenido diagnóstico `{pid, ts, nonce}`. Espera acotada (poll 50 ms, deadline ≤ 5000 ms, configurable). Staleness por mtime del lock > 10 min (configurable) → unlink + reintentar `wx` una vez. Sin liveness-check de PID. Liberar en `finally`. Nunca purgar `.lock` por patrón.
- Guard de symlink: si el archivo activo es un symlink/junction, se rechaza la escritura (no se sigue el enlace; `writeAudit` avisa por stderr). El guard aplica tanto al camino de rotación como a la rama "línea > tope".
- F-02 (best-effort): si lock/rotación falla, se apende igual al activo **sin rotar y sin lanzar**; solo el append puede lanzar (absorbido por `writeAudit`).
- Purgar solo rotados que matcheen el patrón exacto y tengan > 7 d (clamp al futuro). El rotado recién creado en el append actual se excluye de la purga aunque `utimes` falle y conserve mtime viejo. Nunca tocar activo/lock/archivos ajenos.

### Rotación de `model-outcomes.jsonl` (outcomes de modelos)

El mismo mecanismo de `appendAuditLog` se reusa para el log de outcomes de modelos con prefijo `model-outcomes`:

- Archivo activo: `~/.g360/logs/model-outcomes.jsonl` (resoluble por `--outcomes-file` en `g360 models report`/`--record-outcome`; `~/` = `os.homedir()`; relativas contra `cwd`).
- Patrón de rotados: `model-outcomes-<ts>-<pid>-<rand>.jsonl` (prefijo `model-outcomes`). Rotar por 7d/20MB; guardar línea >20MB como en `audit.js`; purgar solo rotados del prefijo `model-outcomes` >7d. `report` lee SOLO el archivo activo.
- Guard de symlink y semántica F-02 (best-effort) idénticos a `push-api-audit.jsonl`: si el activo es symlink se rechaza la escritura; si lock/rotación falla, se apende igual sin lanzar; fallo de append avisa por stderr `warning: no se pudo registrar el outcome (<basename>): <redactado>` (redactado con `redactToken`, sin rutas absolutas) sin contaminar stdout ni cambiar el exit.

## 9. Superficie de auditoría

`g360 appdata audit [--json] [--root <sandbox>]` es read-only absoluto: inventaría apps bajo `%APPDATA%\G360` y `%LOCALAPPDATA%\G360` (o el `--root` sandbox), más la entrada sintética `g360/global-tooling`. Exit codes: `0` sin hallazgos / `1` con hallazgos / `2` error (el error gana a los hallazgos). `findings` es la unión ordenada de los hallazgos de cada app **más** un finding top-level por cada raíz existente pero inleíble (`RAIZ_NO_DISPONIBLE`, `app: null`, con `ruta` de la raíz). `resumen.erroresRaiz` cuenta las raíces ilegibles. El detalle de schema, flags y ejemplos vive en [`docs/commands.md`](commands.md).

## 10. Manifiesto de desinstalación y `g360 uninstall`

`g360 uninstall <app>` desinstala una app G360 tipo Revo: lee el manifiesto de desinstalación, planifica qué mover y, con `--apply`, mueve entradas y manifiesto a cuarentena. Dry-run por defecto (solo lectura, nada se mueve).

### Ubicación del manifiesto

- Real: `%LOCALAPPDATA%\G360\<app>\install-manifest.json`
- Sandbox `--root <ruta>`: `<root>/local-appdata/G360/<app>/install-manifest.json`

El manifiesto se lee con `lstat` + `openSync`/`fstatSync` (sin escribir) y se valida antes de cualquier movimiento. `lstat` previo rechaza manifiesto symlink/junction de forma determinista. Si falta, `g360 appdata audit` nunca lo descubre como app (no es directorio de app).

### Schema estricto (install-manifest.json)

| Campo | Requisito |
|-------|-----------|
| `schemaVersion` | número exacto `1` |
| `app` | string, coincide case-insensitive con `<app>` del manifiesto |
| `vendor` | opcional; si presente debe ser exactamente `'g360'` (o `null`) |
| `entries` | array, 1..1000 ítems |

Cada entrada: `{ path, role, action, required? }`.

- `role` ∈ `{config, state, cache, logs, tmp, data}`.
- `action` ∈ `{remove, ask, keep}`. `ask` solo es válida para `role === 'config'`.
- `required` opcional booleano. `true` ausente en 1ª ejecución ⇒ error (exit 2); en reintento se tolera.
- Máximo 1 MiB; BOM UTF-8 se descarta al leer.
- Solo propiedades propias (`Object.getOwnPropertyNames`); se rechazan `__proto__`/`constructor`/`prototype` y props desconocidas.

### Gramática de `path`

Relativo a la base del rol:
- `config` base = roaming (`%APPDATA%\G360\<app>`); resto = local (`%LOCALAPPDATA%\G360\<app>`).
- `path === '.'` solo para `config` ⇒ apunta a todo `<app>` (base roaming; `settings.json` queda en `<app>\settings.json`).
- No-config: el primer segmento debe ser exactamente el rol (p.ej. `state\db.sqlite`).
- Rechaza: absolutos, UNC, `:` en cualquier parte, `\0`, `..`, segmentos vacíos (`a//b`, barra inicial/final), segmento `.`, segmentos con punto/espacio final, nombres reservados Windows (case-insensitive, con/sin extensión), duplicados/solapes entre entradas (prefijo case-insensitive).

### Acciones efectivas (tabla)

| Rol | Acción pedida | `--config` | Efectiva | Hallazgo |
|-----|---------------|------------|----------|----------|
| `data` | remove / ask | cualquiera | **keep** (siempre) | `DATA_PROTEGIDA` |
| `config` | ask | keep | keep | `CONSERVADA_POR_DEFECTO` |
| `config` | remove | keep | keep | `CONFIG_NO_AUTORIZADA` |
| `config` | remove | remove | remove | — |
| no-config | remove | — | remove | — |
| cualquier | keep | — | keep | — |

**`data remove/ask → SIEMPRE keep + DATA_PROTEGIDA`**: el rol `data` es protector, nunca se elimina aunque pida `remove`/`ask`. `global-tooling` es nombre reservado: rechazado como app.

### Plan (dry-run)

Solo lectura (`lstat`/`readFile`/`readdir`; sin `mkdir`/`rename`/`unlink`/`rmdir`). Estados por entrada: `planificado` / `conservado` / `ausente`. Cada entrada de `acciones` trae `destino` con la ruta indicativa de cuarentena (no reservada, solo informativa). `required` ausente solo falla en 1ª ejecución.

Resumen semántico: `planificados` (entradas a mover), `movidos` (en apply), `conservados`, `ausentes`, `errores` (incluye fallo de manifiesto `MANIFIESTO_NO_MOVIDO`).

### Apply (movimiento a cuarentena)

Base: `%LOCALAPPDATA%\G360\_quarantine\<YYYYMMDDTHHmmssSSSZ>\<app>\...` (sandbox: `<root>/local-appdata/G360/_quarantine/...`).
- `cuarentena.destino` = `<q>/<ts>/<app>` (directorio de la app dentro de la cuarentena), no `<q>/<ts>`.
- Locales: `<app>/<role>/...`; config: `<app>/config/...`.
- Reserva exclusiva `<ts>` con sufijos `-1..-1024` si colisiona.
- Solo `rename` mismo volumen (sin copiar+borrar, sin `rm`/`unlink`).
- Errores parciales: siguen; ítem fallido se marca `error` con código real (`MOVIMIENTO_FALLIDO`), el resto continúa.
- `ok` del wrapper (`aplicarUninstall`) es `false` cuando `estado === 'error'` o `resumen.errores > 0`.
- Manifiesto ítem implícito: se mueve a `<app>/install-manifest.json` **solo si todo OK** (`manifiesto.resultado = 'movido'`). Si parcial, queda en origen (`manifiesto.resultado = 'conservado-parcial'`). Si no hay movimientos (todas keep/ausente), queda en origen (`manifiesto.resultado = 'conservado'`).
- `manifiesto.resultado` ∈ `planificado` (plan) | `movido` | `conservado` (no hubo movimientos, queda en origen) | `conservado-parcial` (fallo parcial, queda en origen) | `sin-manifiesto` (manifiesto ausente y hay cuarentena previa ⇒ no-op) | `error` (no se pudo mover).
- `resumen.planificados` en apply = `movidos + erroresItems.length` (entradas que se intentaron mover); en dry-run = entradas con estado `planificado`. `manifiesto.resultado = 'conservado'` cuando el destino es inválido (`DESTINO_INVALIDO`) o no hubo movimientos.
- `isValidSlug(name)` (src/lib/hygiene/paths.js): acepta slug `^[a-z0-9][a-z0-9._-]*$`, rechaza punto/espacio final (`app.`, `app `) y nombres reservados Windows por base antes del primer punto (`CON.txt`, `NUL.json` ⇒ inválidos; `app.v1` ⇒ válido). Alineado con `nombreError`.
- Reintento: si ya existe cuarentena de la app (evidencia real: dir `<ts>/<app>` con contenido; ADV-002) y manifiesto ausente ⇒ no-op `sin-manifiesto` exit 0.
- 1ª vs 2ª ejecución: sin cuarentena previa y manifiesto ausente ⇒ `MANIFIESTO_AUSENTE` exit 2. Residual si se borra la cuarentena.
- TTL 30 días, sin auto-purga.

**Fallo de reserva / preflight (ADV-003):** si no se puede reservar la carpeta de cuarentena (raiz LOCALAPPDATA no disponible, camino simbólico/junction, destino inválido, o fallo al crear la carpeta de app en cuarentena) se aborta sin mover nada: `estado='error'`, cada acción `resultado='error'`, `resumen.planificados=0`, `resumen.errores === errores.length`, `manifiesto.origen` no nulo, `manifiesto.resultado='conservado'`, `cuarentena.reservada=false`, y `error`/`errores[]` poblado con el código real. `aplicarUninstall` propaga el resultado real (no `null`) y el comando lo usa. Exit 2 (`CUARANTENA_NO_DISPONIBLE` cuando la causa es EXDEV/raiz no disponible).

**EXDEV en movimiento (ADV-007):** si un `rename` falla con `EXDEV`, se intenta una sola vez, sin retry ni copia; ese ítem queda `resultado='error'` con `CUARANTENA_NO_DISPONIBLE` y se consolida error global `CUARANTENA_NO_DISPONIBLE` (exit 2); el preflight compara el `dev` de la raíz de rol de cada entrada planificada (p. ej. config en roaming) contra el `dev` de la base de cuarentena (o su ancestro existente), y si difieren ⇒ `CUARANTENA_NO_DISPONIBLE` sin movimientos. Si el manifiesto falla con EXDEV, el error global es `CUARENTENA_NO_DISPONIBLE` y el manifiesto se conserva en origen.

**TOCTOU / revalidación:** antes de cada `rename` se revalida contención, tipo e identidad del origen; un origen inseguro se marca como ítem con error y no se mueve.

### Seguridad / TOCTOU

- Allowlist de roles y validación de `path` antes de resolver.
- Rechaza symlink/junction en origen (invalida plan completo, exit 2, sin writes).
- Revalidación de componentes, tipo e identidad (`fileIndex`/`ino`; degradación tipo+size+mtime) justo antes de cada `rename`.
- Destino inválido (componente destino symlink/junction) aborta el resto de la corrida (`DESTINO_INVALIDO`, exit 2); manifiesto queda en origen.
- Endurecimientos: las rutas relativas se rechazan si son absolutas (`path.isAbsolute`: p. ej. otra unidad en Windows) además de `..`; antes del `rename` del manifiesto se revalidan sus componentes y el propio archivo (symlink/junction ⇒ `SIMBOLICO_RECHAZADO`; ausente ⇒ `MANIFIESTO_NO_MOVIDO`, sin moverlo); `appdata audit` hace `lstat` de `_quarantine` antes de leer y nunca sigue un symlink/junction en la base (`CUARENTENA_ILEGIBLE`).
- TOCTOU residual: entre plan y `rename` un proceso externo puede modificar el archivo.

### `_quarantine` excluido del discovery

`g360 appdata audit` excluye explícitamente el directorio `_quarantine` como app (nunca se lista como app, ni `NOMBRE_INVALIDO`). Aparte lo audita sin borrar: reporta `CUARENTENA_EXPIRADA` (warn; `edadDias` mtime del dir `<app>` > TTL 30d) y `CUARENTENA_ILEGIBLE` (error; base/nivel ilegible) como findings top-level; si hay `CUARENTENA_ILEGIBLE` el `error` del documento es `{codigo:'CUARENTENA_ILEGIBLE', mensaje}` y exit 2. No sigue symlinks/junctions dentro de `_quarantine`.

## 11. Aplicación en plantillas (Q-025c)

Los helpers de higiene de datos se incluyen en las plantillas G360 y aplican
este contrato (§1-4) en cada stack.

### Python (5 plantillas)

- Archivo: `src/core/g360_hygiene.py` (idéntico en `python-cli`,
  `python-customtkinter`, `python-flet`, `python-flet-migrate`,
  `python-flet-polished`), 289 líneas (solo stdlib).
- `APP_ROLES = ('config','state','cache','logs','tmp','data')`.
- `get_dirs(app, environ=None)` → dict rol→Path (no crea). Valida slug
  `^[a-z0-9][a-z0-9._-]*$` (`ValueError` si inválido).
- `ensure_dirs(app, environ=None)` crea `<app>` config +
  `state/cache/logs/tmp/data`.
- `sweep(app, environ=None, now=None, limits=None)` → resumen por rol
  `{'cache':{'borrados':n,'bytes':n}, ...}`. Solo `cache`/`logs`/`tmp`.
  TTL: cache 30d, logs 7d, tmp 24h (`now - mtime > ttl` estricto; mtime futuro
  no borra). Topes: cache 200MB, logs 20MB; si se excede sin vencidos
  suficientes, borra regulares más antiguos oldest-first hasta el tope.
  Best-effort, idempotente, solo archivos regulares, no desciende
  symlinks/junctions, nunca toca config/state/data, dir ausente ⇒ no-op.
- `sweep_at_startup()` deriva el app id de `skill.json` (`name`) o del nombre
  del proyecto (slug), llama `sweep` y traga excepciones (silencioso).
- Entrypoint de cada plantilla llama `sweep_at_startup()` en try/except antes
  de arrancar UI/CLI.
- `platformdirs>=4.0.0` declarado donde hay archivo de dependencias
  (`requirements.txt`/`pyproject.toml`); si no está instalado, fallback a
  `APPDATA`/`LOCALAPPDATA` (Windows) o `~/.config`/`~/.local/share`
  (no-Windows). `python-cli` (sin archivo de deps) lo documenta en su README
  como opcional.
  - **Guarda de identidad de entorno:** `platformdirs` solo se consulta cuando
    `environ is os.environ` (el entorno real del proceso). Cuando se inyecta un
    `environ` custom (sandbox/test), se resuelve directo por `APPDATA`/
    `LOCALAPPDATA`/`XDG`/`Path.home()`, por lo que los tests son deterministas
    y no dependen de si `platformdirs` está instalado ni de qué devuelva.
- Cada README de plantilla Python incluye la sección `## Higiene de datos`.

### Node/JS (6 plantillas)

- Archivo: `scripts/g360-hygiene.mjs` (idéntico en `desktop-tauri`,
  `lit-web`, `solid-web`, `svelte-web`, `web-pwa`, `web-react-vite`), ESM,
  Node >=18. Import dinámico try/catch de `env-paths` con fallback a
  `APPDATA`/`LOCALAPPDATA` (o XDG); `envPaths('G360', { suffix: '' })`.
- Misma API que Python: `APP_ROLES`, `getDirs(app,{env})`, `ensureDirs`,
  `sweep(app,{now,limits,env})`, validación de slug.
- CLI ejecutable: `node scripts/g360-hygiene.mjs` deriva el app id con la
  precedencia `G360_APP_ID` → `skill.json` (`name`) → `package.json` (`name`)
  → `basename(process.cwd())` (slugificado), imprime 1 línea resumen, exit 0
  aunque haya errores. `sweepAtStartup()` reusa la misma función
  `derivarAppId(env)`.
- `env-paths`^3.0.0 en `dependencies`; scripts `hygiene`, `predev`,
  `prebuild` = `node scripts/g360-hygiene.mjs`.

### Guía Tauri/Electron

- **Tauri/Rust:** mapear dirs a `%APPDATA%\G360\<app>` (config) y
  `%LOCALAPPDATA%\G360\<app>\{state,cache,logs,tmp,data}` con `app.path()`
  o el crate `directories`; correr `sweep` al inicio; nunca tocar `data`.
- **Electron:** `app.getPath`/env-paths en el proceso main, `sweep` en
  `whenReady()`; nunca tocar `data`.
- **Node/dev:** `npm run hygiene` (también `predev`/`prebuild`).

Véase `G360-CLI-SKILL.md` sección "Higiene de datos en plantillas" y
`src/assets/harness/AGENTS.md` subsección "Higiene de datos de la app".
