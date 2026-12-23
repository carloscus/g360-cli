<!-- g360:workspace:begin -->
# AGENTS.md — <nombre>

Workspace G360 generado por `g360 workspace init|sync`.

> El bloque entre los markers `g360:workspace` lo gestiona `g360 workspace` y se
> regenera sin perder lo que escribas afuera. `g360 agents` usa markers
> distintos (`g360:agents`) y nunca toca este bloque.

## Verificación

Un solo comando deja el repo listo y verifica que todo esté en verde:

```bash
npm ci
npm test
node scripts/validate-assets.js
```

- Stack: node (npm)
- Tests: Vitest

## Instalación

```bash
npm ci
```

## Estructura

- `src/`
- `scripts/`
- `src/lib`

## Variables de entorno

El código lee estas variables: documentá cada una con su default en `.env.example`.

- `DB_URL`
- `LOG_LEVEL`
- `PYTHON`
- `USERNAME`

## Convenciones

- Los scripts de `package.json` son la interfaz del repo: agregar un comando nuevo es agregar un script.
- Tests con Vitest/Jest junto al módulo (`*.test.js`).
- Comentarios que expliquen el *por qué*, no el *qué*.
- Tests de filesystem: usar `fs.mkdtemp` para crear un directorio temporal real en `beforeEach` y `fs.remove` en `afterEach`. No usar `vi.mock('fs-extra')` ni `vi.mock('fs')`, ya que generan falsos positivos/negativos y contaminación entre tests.
- **Generación de archivos desde scripts**: usar arrays de líneas, UTF-8 explícito y evitar here-strings con acentos/backticks (patrones seguros en Windows).

## Reglas de este repo

- **Autosuficiente**: `git clone` + el comando de verificación debe dejar la app levantada y los tests en verde, sin red y sin ayuda de una persona.
- **Tests honestos**: nada de `it.skip`, `pytest.mark.skip`, `xfail` ni `assert true` para forzar verde.
- **Entorno declarativo**: toda variable de entorno va en `.env.example` con un default seguro.
- **Sin paths de tu máquina**: nada de rutas absolutas locales ni secretos en el código.
- **Evidencia**: al entregar, reportá el comando que corriste y su salida. Si no pudiste verificar, decilo.
<!-- g360:workspace:end -->
