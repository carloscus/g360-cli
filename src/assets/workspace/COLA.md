# COLA.md - cola de tareas del ecosistema G360

Regla base: una tarea = una area = un worktree/rama = una sesion. Una sola tarea
`en curso` por repo. El orquestador toma el primer item `pendiente` cuyas
dependencias esten `hecha` y cuya precondicion responda; si no, lo deja
`bloqueada` y encola el prerrequisito.

Estados: pendiente | bloqueada | en curso | en revision | hecha | descartada
Criterio de hecho = comando + salida esperada (evidencia). Precondicion = comando ejecutable.

| ID | Repo | Area | Tarea | Archivos previstos | Depende de | Precondicion | Criterio de hecho | Estado |
|----|------|------|-------|--------------------|------------|--------------|-------------------|--------|

> `COLA.md` vive en `projects/COLA.md` (ruta real del harness). `init` la crea
> solo si no existe; `sync` nunca la toca.
<!-- g360:workspace:begin -->
<!-- g360:workspace:end -->
