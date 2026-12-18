# Spec del contrato abstracto de agentes

## 1. Objetivo
Definir un contrato abstracto de agentes, TUI-agnostico, con dimensiones (assurance, effect, interaction, enforcement), capacidades, grammar, roles, prompts, esquemas de salida, esfuerzo, aislamiento y criterios de equivalencia totalmente especificados.

## 2. Modelo del contrato
Campos obligatorios: schemaId (URI), role, assurance, effects[], interactions[], enforcement, permissions (deny-only), effort (enum 7), isolation (objeto), promptRef (URI), outputSchema (SchemaRef).
Extensiones solo por extensions[] con extensionId de vendor.

## 3. Motor de validacion y salidas de decision
Entradas: assurance, effect, interaction, enforcement. Salidas: ALLOW, DENY, REQUIRE_APPROVAL, ADVISORY, DEGRADE, FAILSAFE_DENY.
Reglas de precedencia: forbidden/auto-deny/deny => DENY. required + requested-only/not-enforceable => REQUIRE_APPROVAL. enforced > advisory. advisory => ADVISORY. allow => ALLOW. enforcement=not-enforceable no relaja forbidden/auto-deny. subagent+recursive => REQUIRE_APPROVAL. credential => REQUIRE_APPROVAL minimo.

## 5. Grammar portable con subgramatica
Tokenizador canonico: WORD, SINGLE_QUOTED, DOUBLE_QUOTED, ESCAPED, PARAM_EXPANSION, CMD_SUBSTITUTION, ARITH_SUBSTITUTION, REDIRECT, OPERATOR_COMPOSITE, PIPE, GLOB, HEREDOC_BODY, COMMENT.
Subgramaticas: POSIX, PowerShell, CMD, Node/npm/npx.
Wrappers: cmd /c, pwsh -Command, bash -c, npx, python -m, shebang. Re-tokenizacion detras de WRAPPER_BOUNDARY.
Redirecciones siempre efecto secundario. Comand substitution debe resolver a conjunto finito.
Superficies de bypass: >, >>, <, 2>, |, &&, ||, ;, &, cmd /c, pwsh -Command, bash -c, npx, python -m, shebang, iex, --%.
Matching por tipos de token, no regex de texto.

## 6. Capacidades dimensionales
HarnessRequirements: tools[], isolation, mode, interactive, roundTrip.
ModelPreferences: qualityTier, effort, distinctModelFamilyFrom, cost.
Dimensiones de efecto: read, create, update, delete, execute, network, credential, subagent.
Dimensiones de mecanismo: tool, verb, process, environment, device, approval, external-side-effect.

## 7. Roles: scope/phase/authority/canBlock
Role = { id, scope[], phase[], authority[], canBlock, maxEffort }.
canBlock=true requiere authority que incluya block. A lo sumo un rol canBlock por gate.
## 8. Taxonomia de enforcement por harness
4 niveles: native-enforced, wrapper-enforced, requested-only, not-enforceable.
Claude Code: native-enforced. OpenCode: wrapper-enforced. Kilo: requested-only. Cline: requested-only/not-enforceable. Cursor/Copilot: not-enforceable.
Regla dura: nunca publicar un nivel superior al verificado.

## 9. Criterios falsables de anti-sesgo y equivalencia
Equivalencia: PASS (todos invariantes), DEGRADED (divergencia codificada y vigente), FAIL (divergencia no codificada o invariante violado).
Corpus comun versionado con casos permitidos, prohibidos, wrapper/opacos, redirecciones, expansiones opacas, recursion, credenciales, efectos mutantes, NEGATIVOS.
Invariantes exactos: cerradura, negativos, idempotencia, monotonia de permisos, failsafe, determinismo, prompt identity, aislamiento.
Umbrales: 100% filas tabla, 100% superficies bypass, >=1 caso por (efecto x mecanismo), 100% acciones canonicas mapeadas, >=95% cobertura lineas, >=1 caso por fila tabla degradacion.
Property/fuzzing con fast-check: idempotencia, failsafe total, no bypass por ruido, conjuncion deny-only, composicion, cerradura tabla.
expectedDivergence: schema cerrado con id, harness, condition, owner, expiresOn, expiryTrigger, rationale. Expiracion vencida => FAIL.
Politica anti-sesgo: corpus multi-autor, revision a ciegas, umbrales verificados por script, prompts compuestos fuera del corpus.

## 10. Mapeo contrato-guardian
effectivePermission = permission(contrato) - union(denySet(guardian)). Guardian es deny-only. Contrato no define applied_por ni aprobado_por.
## 11. Esquemas de salida por \/URI
SchemaRef = { id: g360://output/<name>/<version>, pin?, fallback: free }.
Descubrimiento local primero. Pinning verificado. Fallback free con campos minimos: verdict, notVerified, evidence.
## 12. Identidad: id vs extensionId vs vendorRole
id: identificador canonico. vendorRole: nombre del vendor. extensionId: identificador de extension.
Reglas: id es el que usan los contratos; vendorRole/extensionId son metadatos. Catalogo ampliable sin cambio de schema.

## 13. Esfuerzo: enum de 7 niveles + degradacion
Effort = none | minimal | low | medium | high | xhigh | max.
Tabla de degradacion por harness. Degrade produce DEGRADE con expectedDivergence o advertencia. effort ausente => medium.
## 14. Aislamiento como objeto
Isolation = { kind, filesystem, network, credentials, workdir, recursionDepth, enforced }.
Reglas: process sin filesystem.enforced=readonly no puede etiquetarse read-only. container/vm requieren filesystem y network declarados. recursionDepth < 1 prohibe subagent. credentials.mode=inherited + effort != none => REQUIRE_APPROVAL.
## 15. PromptRef con identidad (3 capas de composicion)
1. Body canonico: seccion delimitada que debe incluirse exactamente.
2. Metadata serializable: JSON canonico.
3. Wrapper: plantilla con transformaciones permitidas declaradas (whitelist).
URI con identidad: g360-prompt://<role>@<bodyVersion>+<metadataVersion>+<wrapperVersion>+<digest>.
digest = SHA-256 hex sobre serializacion canonica de body||metadata||wrapper.

## 16. Riesgos y alternativas descartadas
Ver tabla en la spec completa (8 riesgos + 7 alternativas descartadas).
## 17. Criterio de aceptacion verificable
1. npm test pasa con 0 skips.
2. validate-assets termina en OK.
3. El schema valida: contractVersion obligatorio; negociacion con MAJOR distinto => CONTRACT_VERSION_MISMATCH.
4. Default-deny demostrado.
5. Last-match-wins demostrado.
6. Killer tests (superficies de bypass).
7. ask no interactivo => auto-deny con timeout.
8. AdapterResult y AgentOutput validados por schemas separados.
9. Graduacion: rol read-only con shell allow en Kilo => degraded + residualRisk.
10. Cuerpo canonico es substring exacto del prompt final.
11. Interseccion: effectivePermission = min(contrato, guardian) demostrada.
12. Indice de cobertura generado.
13. Al agregar un rol al catalogo, el schema no cambia.

## Decisiones clave resueltas

1. Identidad canonica: id UUID v4 en frontmatter.
2. Enums ampliados: tipo: bug|decision|postmortem|seguridad|nota. estado: abierto|resuelto|riesgo-identificado|desplegado-pendiente-de-push|pendiente-de-push.
3. Fuente de verdad INDEX: derivado de las notas.
4. Sync: unidireccional source->dest.
5. Alcance audit --memoria: modo separado.
6. Resolucion del vault: variable de entorno G360_MEMORIA_VAULT o config.

## Correcciones del adversary integradas

- Formato INDEX: separador inequivoco con escape, rutas POSIX relativas, parsing por prefijo de claves, solo lineas en seccion Notas.
- Frontmatter: campos extra permitidos (warning), campos requeridos validados estrictamente. id y updated_at obligatorios. titulo y resumen obligatorios.
- Path traversal: path.resolve + verificacion de prefijo con separador. Rechazar absolutos, .., barras invertidas, URLs.
- audit --memoria: modo/seccion separada. Severidades solo error/warning. No muta contadores del audit de proyecto.
- Rutas absolutas: MEMORIA.md parametriza la ruta del vault. No hardcodear C backslash Users backslash ccusi.
- Variables de entorno: G360_MEMORIA_VAULT en .env.example con default vacio.
- Scope del audit: subdirectorios bugs/ y decisiones/, extensiones .md, exclusion de _template.md y backups/.
- INDEX editabilidad: derivado de notas. No editable a mano.
- Sync: unidireccional source->dest. Regenerar INDEX desde notas. No degradar resuelto a abierto. No duplicar.
- Encoding: UTF-8 con deteccion de BOM y U+FFFD. Escrituras atomicas.
- postmortem: directorio opcional, no obligatorio en audit.
- audit --memoria precedencia: --memoria con --vault obligatorio si no se puede derivar.
- MULTIAGENTE.md/HANDOFF.md: actualizar para no contradecir la memoria compartida.
- Vault real: no testear contra el vault del usuario. Usar fixtures versionados.
- git del vault: sync no hace merge de git. Detectar vault no-git y fallar o documentar.
