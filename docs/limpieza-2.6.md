# Limpieza 2.6.0 — chore/limpieza

**Rama:** `chore/limpieza` (base `feat/slides-html` 9fb4a5a)  
**Versión:** 2.6.0 (2026-12-18)  
**Objetivo:** dejar el repositorio limpio sin cambiar comportamiento de producción.  
**Resultado:** `git status` limpio tras la fase; solo se agregan 2 archivos no trackeados en F4 (este doc + CHANGELOG ya trackeado).

## F1 — Borrado (bc2550e): basura trackeada

Se borraron 9 directorios + 33 archivos trackeados (~15 MB; 903 entradas), sin tocar `opencode-config.json` ni `setup.permissions*.test.js`.

Copias del paquete: `_audit-2.3.0-package/`, `_audit-node-modules/`, `_audit-tmp/`, `_audit-install-temp/`, `g360-p1-install-230/`, `.audit-local/`, `.audit-npm/`, `g360-cli-2.3.0.tgz`.

Dumps/reportes: `_dry-run*`, `_audit-dry-run*`, `_tarball-*`, `.audit-tarball-inventory*`, `npm_*.txt`, `output/results/scan-error/vitest-run/git-diff-stat.txt`, `vitest-report*.json`.

Ad-hoc: `_check.mjs`, `_gen-assets.mjs`, `_gen/`, `generate_manual.py` x2, `.tmp_git_CHANGELOG.md`, `CHANGELOG_new.txt`, `review.diff`, `.tmp-scan-test-final/`.

`.gitignore` se amplió con patrones para que no vuelvan a trackearse.

## F2 — Archivo (7447e5d): docs históricos

10 docs de análisis movidos a `docs/archive/`; 4 de ellos (3 specs + handoff) a `docs/archive/specs/`; índice en `docs/archive/README.md`.

## F3a — Legacy (f5fbb44): wrappers pptx

Se borraron wrappers sin importadores `src/assets/pptx/themes/{base,cipsa,g360}.js`. Se conserva barrel `themes/index.js` y `layouts/base.js`.

Clarificaciones en SKILL:
- `present`: árbol/manifest (NO slides). Para slides usar `g360 slides` / `g360 pptx`.
- `capture`: ad-hoc/legacy. Gate de calidad -> `g360 ui check`.
- `evaluator`: documentado.

## F3b — Docs/meta (4daf1f8)

- `README.md`: paths rotos corregidos a `src/assets/harness/...`; ejemplo de versión a 2.6.0.
- `stacks.json`: target flet 1.0.5 -> 1.1.4; `auditor.test.js` y `stacks-generator.test.js` actualizados.
- Refs inexistentes quitadas (AGENTS/STACKS); numeración AGENTS-UIUX.

## Backlog / no tocado en esta fase

- `src/styles/g360-tokens.css` snapshot commiteado: verificar si sigue.
- Renombrar/consolidar `present` con `list`.
- Comandos sin test: `clean`, `convert`, `docs`, `pptx`, `registry`, `evaluator`, `set-accent`, `signature`.
- `layouts/index.js` sin importadores.
- Solape de docs: declarar canónico por tema; grafo de docs.

## Verificación

- `npx vitest run`: 97 files / 1334 tests, 0 failed.
- `node scripts/validate-assets.js`: OK.
- `git status --short`: solo los 2 archivos de F4 (`docs/limpieza-2.6.md` y `CHANGELOG.md`).
