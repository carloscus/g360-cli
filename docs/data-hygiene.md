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

## 9. Superficie de auditoría

`g360 appdata audit [--json] [--root <sandbox>]` es read-only absoluto: inventaría apps bajo `%APPDATA%\G360` y `%LOCALAPPDATA%\G360` (o el `--root` sandbox), más la entrada sintética `g360/global-tooling`. Exit codes: `0` sin hallazgos / `1` con hallazgos / `2` error (el error gana a los hallazgos). `findings` es la unión ordenada de los hallazgos de cada app **más** un finding top-level por cada raíz existente pero inleíble (`RAIZ_NO_DISPONIBLE`, `app: null`, con `ruta` de la raíz). `resumen.erroresRaiz` cuenta las raíces ilegibles. El detalle de schema, flags y ejemplos vive en [`docs/commands.md`](commands.md).
