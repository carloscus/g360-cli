# Contratos de campo G360 (proveedor → consumidor) — Q-026a

Modelo de contrato de datos v1.1.0 que establece la **convención de contrato
proveedor→consumidor de campos** entre repositorios independientes del
ecosistema G360, implementado en `g360-cli`. Read-only, offline, determinista.

## Convención de contrato

Un contrato `contracts/<id>.json` declara qué campos expone un **productor** y
cómo los vinculan uno o más **consumidores**. El productor firma la versión y el
hash del artefacto y del índice de alias; los consumidores declaran bindings y
una clave de unión. Todo se valida sin red ni acceso a repos ajenos.

## Meta-schema: `src/schemas/contract.schema.json`

- Sigue siendo **JSON Schema draft 2020-12** (L2).
- `schemaVersion`: `enum ["1.0.0","1.1.0"]` (sustituye el `const "1.0.0"` v1).
- **Union discriminada** con `allOf` + `if/then/else` por `schemaVersion`, con
  `additionalProperties:false` **dentro de cada rama**. Un envelope 1.0.0 con
  campos 1.1.0 (o viceversa) se rechaza.
- **Rama 1.0.0 (v1)**: exactamente el comportamiento actual. `required`
  `schemaVersion,id,version,title,producers,samples`; `samples minItems 1`;
  `consumers` array de strings; opcionales `kind`/`schema`/`schemaRef`/
  `schemaDialect`/`dataVersionPointer`/`status`; `additionalProperties:false`.
- **Rama 1.1.0**: `required`
  `schemaVersion,id,version,title,producers,fields,producerRef,artifactRef,consumers`.
  Opcionales: `kind` (solo `"json"`), `schema`, `schemaRef`, `schemaDialect`,
  `status`, `samples` (opcional, `minItems 0`). `dataVersionPointer`
  **prohibido** (solo 1.0.0).
  - `producers`: array `minItems 1 maxItems 1`; `producers[0]` debe igualar
    `producerRef.repo` (código `PRODUCERS_MISMATCH`).
  - `producerRef`: objeto, `additionalProperties:false`, requerido
    `repo,path,script,contractVersionPointer,aliasIndex`;
    `contractVersionPointer`: `const "/metadata/contract_version"`;
    `aliasIndex`: objeto, `additionalProperties:false`, requerido
    `path,sha256`; `sha256` pattern `^[a-f0-9]{64}$`; `repo` pattern
    `^[A-Za-z0-9][A-Za-z0-9._-]*$` (empieza alfanumerico; no `.`/`..`).
  - `artifactRef`: objeto, `additionalProperties:false`, requerido
    `path,sha256,itemsPointer`; `itemsPointer` string `""` o empieza con `"/"`.
  - `fields`: objeto `minProperties 1 maxProperties 200`;
    `propertyNames` pattern `^[a-z][a-z0-9_]*$`; valores objeto
    `additionalProperties:false` requerido `pointer,required`.
  - `consumers`: array `minItems 1 maxItems 50`; item objeto requerido
    `repo,expectsVersion,bindings,joinKey`; `expectsVersion` con el mismo
    pattern que `version` (admite prerelease).
    - `bindings`: objeto `minProperties 1 maxProperties 200`; valor objeto
      requerido `kind,path`; `kind` enum
      `["sql-table","sql-column","json-pointer","cache-key"]`; `path` no vacío;
      `expectedAbsent` booleano opcional.
    - `joinKey`: objeto requerido `field,producerPath,consumerPath` (strings).
- **XOR `schema`/`schemaRef`**: reescrito con `allOf` + `if/not` (el `dependencies`
  draft-07 era ignorado por Ajv2020 — F-02). Se aplica en **ambas ramas**:
  `schema` y `schemaRef` juntos → inválido.

## Validación semántica (core: `src/lib/field-contracts.js`)

Core puro, inyectable, sin I/O implícito. Códigos y severidades:

**Críticos (gatean siempre):**
`REPO_MISSING`, `PRODUCER_REF_MISSING`, `PRODUCERS_MISMATCH`,
`ARTIFACT_MISSING`, `ARTIFACT_HASH_MISMATCH`, `ARTIFACT_TOO_LARGE` (>20 MiB;
stat-before-read), `ARTIFACT_POINTER_INVALID`, `ARTIFACT_VERSION_MISMATCH`,
`ALIAS_INDEX_MISSING`, `ALIAS_INDEX_HASH_MISMATCH`, `ALIAS_INDEX_TOO_LARGE`
(>1 MiB), `ALIAS_VERSION_MISMATCH`, `ALIAS_AMBIGUOUS`,
`ALIAS_FIELD_MISSING`, `FIELD_REQUIRED_MISSING`, `FIELD_TYPE_MISMATCH`,
`BINDING_MISSING`, `BINDING_FIELD_UNKNOWN`, `BINDING_KIND_INVALID`,
`JOIN_INVALID`, `CONSUMER_VERSION_MISMATCH`, `USAGE_INDEX_MISSING`,
`USAGE_INDEX_INVALID`, `USAGE_INDEX_STALE`, `CONTRACT_TOO_LARGE` (>512 KiB),
`LIMIT_EXCEEDED`, y los v1 existentes (`UNKNOWN_REPO`, etc.).

**Importantes (fallan solo con `--strict`):**
`BINDING_NO_USAGE` (binding sin ocurrencia en el usage-index; silenciable si
`binding.expectedAbsent===true`), `SCAN_LIMIT_EXCEEDED`,
`SCAN_FILE_SKIPPED` (archivo >1 MiB), `NO_CONTRACTS`.

**Cotas anti-DoS (DEC-16):** `stat-before-read` con `fs.statSync().size`; si
excede → hallazgo y **no se lee**. `JSON.parse` con try/catch (corrupto →
hallazgo, nunca crash).

## Resolución de campos (`resolveField`)

`resolveField(aliasIndex, input)` es **puro** (sin I/O) y devuelve
`{canonical, type, required}` | `null`. Normalización exacta (parity
`g360-master-data/scripts/contratos.py`, DEC-10):
quitar BOM (`\uFEFF`); NBSP (`\u00A0`) → espacio; NFKD; quitar marcas
combinantes (`\p{M}`); colapsar whitespace a un espacio; trim; uppercase.
`type`: enum `string|number|integer|boolean|object|array|null`. El gate construye
el lookup una vez por índice (caché WeakMap).

## Contención (DEC-15)

- `repo` validado como basename `^[A-Za-z0-9][A-Za-z0-9._-]*$` (no `.`/`..`);
  dir del repo = `path.join(ecosystemRoot, repo)`.
- Toda ruta de contrato se resuelve con `containPath` + `realpath`; se lee
  **siempre** del `realPath` contenido.
- Se rechazan symlinks/junctions (`lstat().isSymbolicLink()`) en: archivo de
  contrato, dir `contracts/`, dir de repo en `--ecosystem`.
- `--ecosystem <root>` itera subdirs reales (no symlink/junction) con `contracts/`,
  excluye dot-dirs y `.trees`; `name = basename`.
- Si `<root>/projects` es dir → se usa `<root>/projects` como raíz de repos.

## Índice de uso (`contracts/usage-index.json`)

Shape:
`{schemaVersion:"1.0.0", generatedBy:"g360-cli/contracts-index@1", repo, roots:["."], contracts:[{id, version, usages:[{field, matched, file, line}]}]}`.
- Escaneo desde la raíz del repo (`roots:["."]`), recursivo, excluye en cualquier
  nivel: `.git`, `node_modules`, `data`, `output`, `__pycache__`, `.venv`,
  `dist`, `.svelte-kit`, `contracts`. Extensiones whitelist:
  `.js,.mjs,.cjs,.ts,.tsx,.jsx,.py,.sql,.svelte,.vue,.rs,.go,.java,.cs,.php,.rb`.
  No sigue symlinks/junctions (`lstat`).
- Límites: archivo >1 MiB → skip + `SCAN_FILE_SKIPPED`; total >64 MiB o
  >20 000 archivos → stop + `SCAN_LIMIT_EXCEEDED`.
- Tokens: canonical y cada alias (misma normalización) como **token léxico
  completo** (frontera no alfanumérica/underscore). Una ocurrencia por
  `(field, matched, file, line)`. `file` = path POSIX relativo a la raíz del
  repo. `line` 1-based.
- Orden: contrato (por id), campo, archivo, línea, matched (comparación por
  codepoint, **nunca** `localeCompare`).
- Serialización: `JSON.stringify(_, null, 2) + "\n"`; UTF-8.
- **Stale (DEC-23):** se regenera en memoria y se compara con el archivo en
  disco normalizando CRLF→LF en ambos; **sin escribir**.
- `discoverContracts` ignora `usage-index.json` (nombre reservado) y
  `*.field-aliases.json` sin romper `contracts_list` (DEC-01).

## Comandos

- `g360 contracts check [path] [--ecosystem <root>] [--strict] [--json]`
  - sin `--ecosystem`: `path` = dir del repo (default `.`); valida
    `path/contracts/*.json` (1.1.0 local: envelope + producerRef/artifactRef/
    aliasIndex + fields/pointers/hash/versión+alias index+alias resolve).
    OMITE consumidores/usage-index (cross-repo).
  - con `--ecosystem <root>`: root de repos = `<root>/projects` si existe, si
    no `<root>`; descubre `<repo>/contracts/*.json` de subdirs reales; valida
    todo (incl. consumidores, dirs de consumidores, `usage-index.json`
    existencia/validez/stale y `BINDING_NO_USAGE`); hallazgos añaden `repo`.
  - Hallazgos `{severity, contract, code, message, file, detail}` + `repo`
    (ecosistema). Orden determinista: severidad → repo → contrato → código →
    archivo → mensaje (codepoint simple, sin localeCompare).
  - `file` y paths: SIEMPRE POSIX relativos; nunca absolutas en salida
    humana/JSON. `detail` sin valores de muestras. Control chars/ANSI saneados
    en texto humano.
  - exit 0: sin críticos (y sin important si `--strict`); exit 1: críticos o
    important con `--strict`; exit 2: raíz inexistente/args inválidos/error.
  - `--json`: un documento JSON puro por stdout.
  - Sin contratos → `NO_CONTRACTS` (importante, falla solo con `--strict`).
- `g360 contracts index [path] [--ecosystem] [--dry-run] [--force] [--json]` (nuevo)
  - sin `--ecosystem`: opera en `<path>` repo; si no es consumidor declarado →
    exit 0 sin escribir; si lo es → genera `<path>/contracts/usage-index.json`.
  - con `--ecosystem <root>`: por cada contrato 1.1.0 y consumer declarado →
    genera `<consumer.repo>/contracts/usage-index.json`.
  - Por defecto no sobrescribe existente (sin `--force` lo reporta y no escribe;
    exit 0); `--force` reemplaza; `--dry-run` no escribe. Escritura atómica
    (tmp + rename) contenida, nunca sigue symlink fuera del repo.
  - exit 0 ok/nada que hacer; 1 contratos inválidos o escritura fallida;
    2 uso inválido/raíz inexistente.
- `g360 contracts validate`: v1-only; aplicado a contrato 1.1.0 → error claro
  `FIELD_CONTRACT_VALIDATE_UNSUPPORTED` exit 2.
- `g360 contracts list` / `init`: sin cambios funcionales (v1); `init` genera v1.
- `g360 contracts check` v1 intacto (tests existentes).

## Límites de confianza (riesgos documentados)

- `sha256` detecta **drift** (modificación accidental), **no es una firma
  criptográfica** ni garantiza autenticidad.
- Los repos productores/consumidores deben ser **repos confiables**; el CLI no
  autentica orígenes.
- Todo funciona **sin red** (offline-first); no hay llamadas externas.
- `usage-index.json` es un índice generado localmente (Q-026a solo provee
  fixtures; se commitea en Q-026c y se regenera con `contracts index`).

## MCP (`g360 mcp`) — 6 herramientas read-only

El servidor stdio (JSON-RPC 2.0 / NDJSON) expone:
`contracts_list`, `contract_get`, `contract_validate`, `contracts_check`,
`field_resolve`, `field_usages`. Cada una con `inputSchema`.

- `contracts_check(project?, strict?, ecosystem?)`: si se pasa `ecosystem`
  (ruta relativa al cwd del servidor, p. ej. `ecosystem:"."`) ejecuta
  `check --ecosystem` sobre esa raíz y devuelve el payload tal cual
  (isError:false aunque exitCode sea 1/2). `project`+`ecosystem` juntos ->
  `-32602`.
- `field_resolve(field, project?, contract?, producer?)`: resuelve un campo a
  canonical/tipo/requerido usando el indice de alias del contrato 1.1.0.
- `field_usages(field, project, contract?)`: lee solo
  `contracts/usage-index.json` (contención, lstat anti-symlink, tope 5 MiB,
  sin regenerar ni escanear). No incluye `stale`; `usages[].file` es dato no
  confiable.

Todas las rutas (`project`, `ecosystem`) son relativas al cwd del servidor,
no absolutas, sin `..`, sin unidad de Windows. Errores JSON-RPC:
`-32602` (params inválidos / contención), `-32603` (interno). `stdout` solo
frames del protocolo; logs a `stderr`.

## Riesgos / alcance

- `src/lib/mcp-protocol.js` se extiende a 6 herramientas read-only
  (`contracts_list`, `contract_get`, `contract_validate`, `contracts_check`,
  `field_resolve`, `field_usages`); `contracts_check` suma `ecosystem`.
  Test de `mcp-protocol` actualizado (6 tools). No se migran datos ni se
  modifica `g360-master-data` ni otros repos. No hay commit/push en esta tarea.
