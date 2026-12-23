<!-- g360:workspace:begin -->
# Worktrees en G360-ecosystem

Una sesión de OpenCode = un worktree = una rama. Así varios agentes trabajan
en paralelo sin pisarse, sin `external_directory` y sin ensuciar `main`.

## Layout

Cada repo de `projects/<repo>` es un repo git independiente. Los trees viven
fuera de los checkouts, en un solo lugar:

```text
projects/.trees/<repo>/<rama>
```

`projects/.trees/` ya existe. No crear worktrees dentro del checkout
(ej. `<repo>/.lane/trees`): duplican `node_modules`/`.venv` bajo el árbol
git y confunden a los scanners.

## Flujo

```powershell
# 1. Desde el repo, crear el tree en una rama nueva
cd projects/g360-cli
git worktree add ../.trees/g360-cli/feat-mi-cambio -b feat-mi-cambio

# 2. Abrir OTRA sesión (WezTerm tab/panel nuevo) en el tree
cd ../.trees/g360-cli/feat-mi-cambio
opencode   # o /plan primero si la tarea es ambigua o grande

# 3. Trabajar normal: /g360 opera sobre el cwd del tree
g360 audit .
g360 review --project .

# 4. Al terminar: merge a main, luego limpiar
cd ../../g360-cli
git merge feat-mi-cambio
git worktree remove ../.trees/g360-cli/feat-mi-cambio
git worktree prune
git branch -d feat-mi-cambio
```

## Reglas

- Una rama = un worktree (git lo impone). `main` del checkout principal
  siempre limpio y en sync con `origin/main`.
- Cada tree con `.venv`/`node_modules` propios (Flet: `run.bat` lo instala).
  Nunca compartir entornos entre trees.
- No correr `g360 convert/clean --force` en dos trees a la vez.
- Probar con detached (`--detach`) solo para auditorías de solo lectura;
  para trabajar, siempre con rama.
- Requisito Windows: el repo no debe contener symlinks commiteados
  (rompen `git worktree add` con `Permission denied`). El estado de IDEs
  (`.antigravitycli/`, `.gemini/`, etc.) va al `.gitignore`, nunca al índice.
- `projects/.trees/` se crea con `.trees/.gitignore` que contiene `*` para
  no versionar worktrees.
<!-- g360:workspace:end -->
