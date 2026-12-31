PLAN g360-cli
PLAN g360-cli

## 1. Que debe incluir la nueva version npm

- Setup del stack (config opencode, agents, providers)
- Convenciones y costumbres (AGENTS.md, HANDOFF.md, MIGRACIONES.md, GLOSARIO, MEMORIA.md)
- Skills y habilidades (orchestrate)
- Conexion a memorias (vault Obsidian G360/agentes)
- Maniobra de worktrees (raiz -> projects -> .trees)
- Plantillas limpias (opencode.json.template, setup.permissions)
- Funcion g360-work para desktop (git worktree add + abrir carpeta)

## 2. Orden de ejecucion

1. Auditar repo g360-cli (estructura, plantillas, skills).
2. Plantillas y setup revisados.
3. g360-work para desktop (worktree).
4. Skills y memorias actualizadas (opencode desktop se mantiene).
5. Versionar y publicar nueva version npm.
6. Reinstalar con npm install -g g360-cli@latest.
7. Verificar en directorio local (AppData\Local\nvm\...\g360-cli).

## 3. Precondiciones (guardian)

- Backup del paquete instalado actual.
- opencode desktop funcionando.
- Memoria vault accesible.

## 4. Verificacion post-publicacion

- npm install -g g360-cli@latest funciona.
- g360 audit pasa.
- Plantillas generan estructura raiz -> projects -> .trees.
- g360-work crea worktree.

---

**Aprobacion humana requerida antes de publicar.**
