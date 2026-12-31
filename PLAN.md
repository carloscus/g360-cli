PLAN g360-cli
PLAN g360-cli

## 1. Que debe incluir la nueva version npm

- Setup del stack (config opencode, agents, providers)
- Convenciones y costumbres (AGENTS.md, HANDOFF.md, MIGRACIONES.md, GLOSARIO, MEMORIA.md)
- Skills y habilidades (orchestrate; herdr solo si se mantiene)
- Conexion a memorias (vault Obsidian G360/agentes)
- Maniobra de worktrees (raiz -> projects -> .trees)
- Plantillas sin herdr (opencode.json.template, setup.permissions)
- Funcion g360-work para desktop (git worktree add + abrir carpeta)

## 2. Orden de ejecucion

1. Auditar repo g360-cli (estructura, plantillas, skills).
2. Quitar referencias herdr de plantillas y setup.
3. Actualizar g360-work para desktop (sin herdr).
4. Actualizar skills y memorias (quitar herdr, mantener opencode desktop).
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
- g360-work crea worktree sin herdr.

---

**Aprobacion humana requerida antes de publicar.**
