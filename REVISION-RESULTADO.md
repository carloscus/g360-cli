CAMBIOS:
  - src/lib/agent-sync.js: (AD-1) resolveBaseDir ahora resuelve lazily, solo si checkHome||applyHome||json; --check-repo solo no exige HOME. (AD-4) ramas CREATE emiten MISSING_TARGET (no BACKUP_FAILED) para errores de escritura no-lock; BACKUP_FAILED reservado para fallos reales de backup. (nota 6) fallback JSON_SCHEMA_INVALID pasa baseDir como 2do argumento a normalizePath.
  - src/commands/audit.js: (AD-2) agrega normalizeHome() y las 4 ramas JSON de auditAgents emiten home: normalizeHome(home) ($HOME) en lugar de ruta absoluta de máquina.
  - src/lib/codes-closure.test.js: (AD-3) cierre de emisión anclado a sintaxis code: 'X' / code: CODES.X / palabra suelta con \b (evita substring debil DRIFT dentro de DRIFT_USER_OWNED, OK ubicuo). Elimina BACKUP_FAILED de CODES/CODIGOS_ESPERADOS/fallos1 (quedo sin emisión tras AD-4 => codigo muerto) y actualiza comentarios.
  - src/lib/harness-sync.js: (nota 5) elimina import muerto loadPromptBody.
  - src/commands/setup.js: (nota 7) comenta que DEFAULT_*_CONFIG es fixture de test (buildDefaultConfigs('', 'user')).
  - src/assets/harness/shared/GUARDIAN.md: (nota 8) ya referencia applyHome + HARNESS_SHARED_DOCS (sin installSharedDocs); sin cambios necesarios.

VERIFICACIÓN:
  1. npm test
  2. node scripts/validate-assets.js
  3. node scripts/validate-assets.js --root <tmpFixture> (body .body.md vaciado => falla) y prompts-dir ausente (=> PROMPTS_DIR_MISSING)
  4. npm run prepublishOnly con HOME/USERPROFILE desdefinidos
  5. node src/cli.js agents-sync --check-repo --check-home --json --home <tmpHome>
  6. node src/cli.js agents-sync --check-home --home <tmpHome>
  7. node src/cli.js agents-sync --apply-home --home <tmpHome>
  8. g360 audit .

SALIDA:
  1. npm test: Test Files 138 passed (138), Tests 2653 passed (2653), exit 0.
  2. node scripts/validate-assets.js: ✅ validate-assets: listo para publicar. EXITCODE=0.
  3. --root fixture con architect.body.md vaciado: ❌ prompt-bodies: ... esta vacio. EXITCODE=1. Fixture sin src/assets/contract/prompts: ❌ prompt-bodies: Falta src\assets\contract\prompts... EXITCODE=1.
  4. npm run prepublishOnly (HOME/USERPROFILE desdefinidos): ✅ validate-assets: listo para publicar. OK $ROOT (ok). EXITCODE=0.
  5. --check-repo --check-home --json --home <tmpHome>: { version:1, root:"$ROOT", home:"$HOME", entries:[...], exitCode:0 }, EXITCODE=0. home es "$HOME", sin rutas absolutas de máquina, schema válido.
  6. --check-home --home <tmpHome-v1>: MANIFEST_LEGACY $HOME (warn), EXITCODE=0. Con drift gestionado en HANDOFF.md: DRIFT $HOME (warn) + ... EXITCODE=1 (FAIL). USER_OWNED (opencode.json): DRIFT_USER_OWNED $HOME (warn), no FAIL por sí solo.
  7. --apply-home --home <tmpHome>: dry-run 0 escrituras (todas would-*, dir vacio, EXITCODE=0). Real: crea .agents/.manifest.json v2 (version:2, hashScheme, planId, userOwned, files; SIN createdAt), EXITCODE=0. 2ª corrida: todo UNCHANGED (idempotente), EXITCODE=0.
  8. g360 audit .: Passed: 10, Failed: 0, Warnings: 0, ✅ Project is G360 compliant!, EXITCODE=0.

PENDIENTE: ninguno.
