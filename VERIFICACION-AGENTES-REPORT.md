# Verificación Técnica de Agentes en `DEFAULT_KILO_CONFIG`

## Hallazgo: Corrección de Diagnóstico Previo

### Conclusión Correta

| Criterio | Resultado |
|---|---|
| Declarados | 9/9 |
| Configurados estáticamente | 9/9 |
| Correspondencia de responsabilidades | 9/9 |
| Compatibilidad operativa demostrada | Pendiente |
| Pruebas operativas | 0/9 |

> **Nota**: La correspondencia de responsabilidades se presenta como **identificación de equivalencias**, **no** como equivalencia funcional demostrada mediante ejecución operativa.

---

### 1. Evidencia de los Nueve Agentes en `DEFAULT_KILO_CONFIG`
### 2. Diferencia Metodológica con Auditoría Anterior

La auditoría previa que concluía "solo 1 agente estaba completo" contenía un error de clasificación debido a:

1. **Búsqueda en fuentes equivocadas**: La auditoría anterior buscaba agentes en archivos `.md` individuales (patrón OpenCode), no en la configuración incrustada de `setup.js`.
2. **No reconocer patrón `g360-*`**: Los roles de Kilo Code vienen prefijados con `g360-`, mientras que OpenCode usa nombres descriptivos sin prefijo.
3. **Detención prematura**: Es probable que la búsqueda se detuviera después del agente `orchestrator` sin revisar los 8 roles restantes.
4. **Confundir ausencia de `.md` con ausencia de instrucciones**: Las instrucciones de cada agente están incrustadas en los prompts de `setup.js`, no en archivos externos separados.

**Comprobación**: Todos los 9 agentes tienen sus instrucciones completas en el prompt, herramientas configuradas y permisos definidos en el rango de líneas respectivo.

---

### 3. Matriz de los Nueve Agentes con Evidencia Detallada

#### Agente 1: `g360-orchestrator` (Línea 48)

- **Descripción**: "Orquestador G360: clasifica nivel A/B/C, delega a subagentes, consolida el reporte. No escribe código."
- **Modelo**: `kilo/kilo-auto/free`
- **Modo**: `primary`
### 5. Trazabilidad de la Corrección Documental

#### Hallazgo Original (Auditoría Anterior)

| Documento | Conclusión | Fecha |
|-----------|------------|-------|
| 03-auditoria-catalogo-agentes.md | 1/9 agentes configurados | - |
| 08-diagnostico-consolidacion.md | 1/9 agentes configurados | - |
| 12-plan-paridad-opencode-kilo.md | 1/9 agentes configurados | - |
| 16-revision-independiente-consolidacion.md | 1/9 agentes configurados | - |
| 18-indice-actualizado-y-correcciones.md | 1/9 agentes configurados | - |

#### Evidencia que Contradice el Hallazgo Original

- **Estructura `DEFAULT_KILO_CONFIG`** en `src/commands/setup.js` líneas 47-285 contiene los 9 agentes completos
- **Cada agente** tiene: identificador, descripción, modelo, prompt, modo, permisos definidos
- **Patrón consistente** de 9 agentes correspondiendo a las 9 categorías en `model-fallbacks.json`
- **Ningún archivo `.md` individual** fue requerido: las instrucciones están incrustadas en el código

#### Conclusión Corregida

| Documento | Conclusión Original | Conclusión Corregida | Justificación |
|-----------|--------------------|---------------------|---------------|
| 03, 08, 12, 16, 18 | 1/9 agentes configurados | **9/9 agentes configurados estáticamente** | Todos los agentes están declarados y configurados en `setup.js` |
| Tipo de configuración | No especificado | **Configuración incrustada** (en setup.js) vs. archivos `.md` externos (OpenCode) | Diferencia metodológica identificada |

---

### 6. Requisitos Pendientes de Validación Operativa

A pesar de la configuración estática completa, lo siguiente **no ha sido verificado operativamente**:

- [ ] Ejecución de `g360-orchestrator` en modo primary
- [ ] Despliegue de subagentes `g360-architect` a `g360-adversary`
- [ ] Flujo de handoff entre agentes en escenario A/B/C
- [ ] Validación de restricciones de permisos en entorno real
- [ ] Salida de reportes con esquema HANDOFF.md consistente

**Estado**: Pendiente de ejecución en entorno controlado. Fuera del scope de esta revisión documental (no se han modificado prompts, modelos ni permisos, ni se han ejecutado pruebas).

---

### 7. Hallazgos Adicionales

1. **`model-fallbacks.json`** ya fue actualizado con campos `costo` y `proveedor_verificado` (mencionado en el contexto inicial)
2. **`setup.js` no fue modificado** durante esta verificación (cumplimiento de restricciones)
3. **La configuración de 9 agentes** corresponde exactamente a las 9 categorías definidas en `model-fallbacks.json`
4. **Todos los agentes** siguen el patrón de: modo subagent (excepto orchestrator primary), permisos de solo lectura, modelos free/Kilo

---
*Informe generado por verificación técnica de configuración estática en `src/commands/setup.js`. Basado en evidencia de código sin modificación de fuentes.*
- **Permisos**: edit: deny, webfetch: deny, websearch: deny, bash (git operations + g360 audit)
- **Equivalente OpenCode**: Orchestrator (gestión de flujo A/B/C, handoff)

#### Agente 2: `g360-architect` (Línea 86)

- **Descripción**: "Arquitecto implementador. Único agente que escribe código. No publica, no despliega, no migra datos."
- **Modelo**: `kilo/nvidia/nemotron-3.5-lightning:free`
- **Modo**: `subagent`
- **Permisos**: webfetch: deny, websearch: deny, bash (git diff/log/show allow, git push/rm deny)
- **Equivalente OpenCode**: Architect (único que escribe código)

#### Agente 3: `g360-reviewer` (Línea 109)

- **Descripción**: "Revisor crítico independiente (Goldfish). Ve solo la spec y el diff, nunca el historial. Solo lectura."
- **Modelo**: `kilo/opencode-go/beam-free:free`
- **Modo**: `subagent`
- **Permisos**: edit: deny, webfetch: deny, websearch: deny, bash (git diff/log/show/status)
- **Equivalente OpenCode**: Reviewer (patrón Goldfish: solo spec + diff, sin historial)

#### Agente 4: `g360-security-auditor` (Línea 134)

- **Descripción**: "Auditor de seguridad y compatibilidad cross-stack (credenciales, CVEs, romper contratos entre repos G360). Solo lectura."
- **Modelo**: `kilo/kilo-auto/free`
- **Modo**: `subagent`
- **Permisos**: edit: deny, webfetch: deny, websearch: deny, bash (git diff/log/show/status + npm audit/ls)
- **Equivalente OpenCode**: Security-auditor (auditoría cross-stack)

#### Agente 5: `g360-data-specialist` (Línea 161)

- **Descripción**: "Especialista en datos y migraciones: esquemas, procesadores ERP, contratos Excel/CSV/JSON, migración incremental."
- **Modelo**: `kilo/kilo-auto/free`
- **Modo**: `subagent`
- **Permisos**: edit: deny, webfetch: deny, websearch: deny, bash (git diff/log/show/status + npm audit/ls)
- **Equivalente OpenCode**: Data-specialist (esquemas y migraciones)

#### Agente 6: `g360-qa-specialist` (Línea 186)

- **Descripción**: "QA y regresión: corre la suite del repo, valida equivalencia y visual (si aplica). No modifica código ni tests."
- **Modelo**: `kilo/kilo-auto/free`
- **Modo**: `subagent`
- **Permisos**: edit: deny, webfetch: deny, websearch: deny, bash (npm test/coverage/vitest/pytest + git diff/status)
- **Equivalente OpenCode**: QA-specialist (validación de suites)

#### Agente 7: `g360-proposer` (Línea 217)

- **Descripción**: "Proposer — produce la especificación técnica. No implementa código. Read-only."
- **Modelo**: `kilo/nvidia/stepfun-ai/step-5-preview:free`
- **Modo**: `subagent`
- **Permisos**: edit: deny, webfetch: deny, websearch: deny, bash: `'*': 'deny'`, task: `'*': 'deny'`
- **Equivalente OpenCode**: Proposer (produce spec técnica)

#### Agente 8: `g360-evaluator` (Línea 237)

- **Descripción**: "Evaluator — consolida reportes del nivel y emite veredicto + recomendación. No implementa. Read-only."
- **Modelo**: `kilo/opencode/qwen3.8-flash:free`
- **Modo**: `subagent`
- **Permisos**: edit: deny, webfetch: deny, websearch: deny, bash: `'*': 'deny'`, task: `'*': 'deny'`
- **Equivalente OpenCode**: Evaluator (consolidación de reportes, veredicto)

#### Agente 9: `g360-adversary` (Línea 265)

- **Descripción**: "Adversary — ataca suposiciones de specs/plans ANTES de implementar. Read-only."
- **Modelo**: `kilo/nvidia/minimaxai/minimax-m3.1-flash:free`
- **Modo**: `subagent`
- **Permisos**: edit: deny, webfetch: deny, websearch: deny, bash: `'*': 'deny'`, task: `'*': 'deny'`
- **Equivalente OpenCode**: Adversary (ataque a suposiciones pre-implementación)

---

El archivo `src/commands/setup.js` contiene los 9 agentes en el objeto `DEFAULT_KILO_CONFIG.agent`, líneas 48 a 285:

| # | Agente | Líneas Inicio | Línea Fin | Modelo | Modo |
|---|---|---|---|---|---|
| 1 | `g360-orchestrator` | 48 | 85 | kilo/kilo-auto/free | primary |
| 2 | `g360-architect` | 86 | 108 | kilo/nvidia/nemotron-3.5-lightning:free | subagent |
| 3 | `g360-reviewer` | 109 | 133 | kilo/opencode-go/beam-free:free | subagent |
| 4 | `g360-security-auditor` | 134 | 160 | kilo/kilo-auto/free | subagent |
| 5 | `g360-data-specialist` | 161 | 185 | kilo/kilo-auto/free | subagent |
| 6 | `g360-qa-specialist` | 186 | 216 | kilo/kilo-auto/free | subagent |
| 7 | `g360-proposer` | 217 | 236 | kilo/nvidia/stepfun-ai/step-5-preview:free | subagent |
| 8 | `g360-evaluator` | 237 | 264 | kilo/opencode/qwen3.8-flash:free | subagent |
| 9 | `g360-adversary` | 265 | 284 | kilo/nvidia/minimaxai/minimax-m3.1-flash:free | subagent |

**Evidencia de código**: Cada agente tiene definidas propiedades completas:
- Identificador y nombre
- Descripción de responsabilidad
- Modelo asignado
- Instrucciones/prompt configurado
- Modo de ejecución
- Permisos y restricciones (edit, webfetch, websearch, bash, task)

---