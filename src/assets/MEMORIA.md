# MEMORIA — Vault de memoria compartida (G360)

Este archivo es el **asset compartido** que define la convención del vault de memoria
compartida como producto. Se instala con `g360 setup` en `~/.agents/MEMORIA.md` y
sirve de referencia para todos los repos del ecosistema G360.

## ¿Qué es el vault de memoria?

Es un directorio de notas en Markdown (una por decisión, bug, postmortem, riesgo o
nota) con frontmatter YAML validable y un `INDEX.md` derivado que las indexa todas.
El vault es el producto de memoria: lo genera y lo mantiene el equipo, no el asistente.

## Ruta del vault

La ruta se resuelve en este orden:

1. Argumento `--vault` del comando `g360 memory <subcomando> [vault]`.
2. Variable de entorno `G360_MEMORIA_VAULT`.
3. Default: `<cwd>/.memoria` (directorio oculto dentro del proyecto actual).

```
G360_MEMORIA_VAULT=C:\ruta\al\vault
```

Ejemplo de uso:

```bash
# Usa G360_MEMORIA_VAULT si está definida, si no <cwd>/.memoria
g360 memory init
g360 memory new "Decisión de arquitectura" --tipo decision --estado abierto

# Vault explícito
g360 memory init C:\proyectos\mi-repo\.memoria
g360 memory validate C:\proyectos\mi-repo\.memoria
```

## Estructura del vault

```
<vault>/
├── INDEX.md          # Índice derivado (se regenera con `g360 memory sync`)
└── notas/
    ├── <id>-<slug>.md   # Una nota por archivo, con frontmatter YAML
    └── ...
```

Cada nota tiene este frontmatter obligatorio:

```markdown
---
id: 550e8400-e29b-41d4-a716-446655440000
tipo: decision
estado: abierto
titulo: Título de la nota
resumen: Resumen de una línea.
vault: C:\ruta\al\vault
updated_at: 2026-12-05T10:00:00Z
created_at: 2026-12-05T10:00:00Z
autor: agente
etiquetas: []
---
```

Campos obligatorios: `id` (UUID v4), `updated_at`, `titulo`, `resumen`.
`tipo` y `estado` usan vocabulario controlado (ver `src/schemas/memoria-schema.json`).

## Comandos

| Comando | Qué hace |
|---|---|
| `g360 memory init [vault]` | Crea `notas/` y `INDEX.md` vacío |
| `g360 memory new <titulo>` | Crea una nota con frontmatter y la registra en INDEX |
| `g360 memory validate [vault]` | Valida frontmatter y concordancia con INDEX |
| `g360 memory export [vault] --out <archivo>` | Exporta notas a JSON |
| `g360 memory import <archivo> [vault]` | Importa notas desde JSON (usa `--dry-run` para prever) |
| `g360 memory sync [vault]` | Regenera INDEX.md desde las notas existentes |

Todos aceptan `--dry-run` para previsualizar sin escribir.

## Índice (INDEX.md)

El `INDEX.md` es **derivado**: nunca se edita a mano. Cada línea tiene el formato:

```
<id>|<tipo>|<estado>|<ruta_posix_relativa>|<titulo>
```

Regenerarlo con `g360 memory sync` (o se actualiza automáticamente con `new` e `import`).

## Seguridad de rutas

Las rutas de nota son siempre relativas al vault, con separador POSIX (`/`).
Se rechazan rutas absolutas, segmentos `..`, backslashes y URLs (previene path
traversal). Véase `src/lib/memoria-index.js:resolverRutaNotaSegura`.
