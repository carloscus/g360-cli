# COLA.md - cola de tareas del ecosistema G360

Regla base: una tarea = una area = un worktree/rama = una sesion. Una sola tarea
`en curso` por repo. El orquestador toma el primer item `pendiente` cuyas
dependencias esten `hecha` y cuya precondicion responda; si no, lo deja
`bloqueada` y encola el prerrequisito.

Estados: pendiente | bloqueada | en curso | en revision | hecha | descartada
Criterio de hecho = comando + salida esperada (evidencia). Precondicion = comando ejecutable.

| ID | Repo | Area | Tarea | Archivos previstos | Depende de | Precondicion | Criterio de hecho | Estado |
|----|------|------|-------|--------------------|------------|--------------|-------------------|--------|
| Q-001 | ecosistema | docs | Contrato unico de redondeo en projects/CONTRATO.md: ROUND_HALF_UP away from zero | projects/CONTRATO.md | - | - | seccion "Redondeo" con tabla de escalas y vectores golden | hecha |
| Q-028c-1 | g360-cli | workspace/task | `g360 task start <repo> <task-id> [--branch] [--dir]` + `g360 task status`: crea worktree+rama, escribe metadatos, actualiza COLA a `en curso`, adapter Herdr opcional | src/commands/task.js (+test), src/lib/task.js, src/cli.js, docs, README | Q-028b | npm test verde | npm test 0 failed + validate-assets 0 + tests con fs.mkdtemp | pendiente |
| Q-004 | g360-erp-nc-sustentor | tests | Test de cuadre por linea: sum(importes redondeados 2) = total | tests/test_redondeo.py | Q-001 | - | test que fije la regla; pytest verde | hecha |

| Q-005 | g360-cli | tests | Arreglar flake de src/cli.integration.test.js (evaluator) | src/cli.integration.test.js (+src) | - | - | 3 corridas seguidas verdes | hecha |
| Q-006a | g360-cli | tests | Tests honestos scan+registry+pptx+set-accent | src/commands/{scan,registry}.test.js | - | - | suite 0 failed | hecha |

- Nota: la COLA real mezcla filas sin repetir header, notas con pipes `|` en texto y filas sueltas al final.
- Q-027 cierre 2026-12-22: ejemplo de nota con campos tipo `| a | b |` que no es fila de tabla.
| Q-016 | g360-cli | hygiene/uninstall | Split A: refactor plan/apply de uninstall | src/lib/hygiene/uninstall.js | - | npm test verde | npm test 0 failed + tests nuevos | hecha |
