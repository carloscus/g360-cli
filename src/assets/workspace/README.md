<!-- g360:workspace:begin -->
# <nombre>

Workspace G360 generado por `g360 workspace init|sync`.

## Verificación

```bash
npm ci
npm test
node scripts/validate-assets.js
```

## Estructura

```
<nombre>/
├── AGENTS.md          # bloque gestionado por g360 workspace (markers)
├── WORKTREES.md       # layout de worktrees del ecosistema
├── README.md          # este archivo
├── projects/
│   ├── COLA.md        # cola de tareas (solo init, nunca sync)
│   └── .trees/
│       └── .gitignore     # `*` para no versionar worktrees
├── templates/
│   └── README_TEMPLATE.md
└── workspace.json     # manifiesto v1 (version, name, remote)
```

## Comandos

- `g360 workspace init [--dir] [--name] [--force] [--dry-run]` — crea/actualiza estructura con markers; idempotente; dry-run no escribe.
- `g360 workspace sync [--dir] [--dry-run]` — actualiza solo la allowlist exacta dentro de markers; preserva `COLA.md`, `workspace.json`, `projects/.trees` y extras; reporta create/update/unchanged/preserved; dry-run no escribe.

## Protección

- Archivos gestionados usan marker block `<!-- g360:workspace:begin -->` / `<!-- g360:workspace:end -->`. `init`/`sync` solo actualizan el contenido DENTRO del marker.
- Archivo existente SIN marker = `preserved`, nunca se sobrescribe (ni con `--force`).
- `COLA.md` y `workspace.json` nunca se sobrescriben.
<!-- g360:workspace:end -->
