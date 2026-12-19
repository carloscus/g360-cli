/**
 * @file docs.test.js
 * @description Tests honestos del comando `docs(level, options)`.
 * Todo se escribe en un directorio temporal (mkdtemp) y se limpia en afterEach.
 * No se mockea fs ni fs-extra. No se escriben rutas absolutas de la maquina.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';

let originalCwd;
let tmpDir;
let logSpy;
let errorSpy;

function captureConsole() {
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
}

function restoreConsole() {
  logSpy.mockRestore();
  errorSpy.mockRestore();
}

async function importDocs() {
  const mod = await import('./docs.js');
  return mod.docs;
}

function consoleOutput(spy) {
  return spy.mock.calls.map((c) => c.join(' ')).join('\n');
}

/** Proyecto JS realista: package.json + manifest + src/index.js (clase + import relativo) */
function makeJsFixture(dir) {
  fs.ensureDirSync(path.join(dir, 'src'));
  fs.writeJsonSync(path.join(dir, 'package.json'), {
    name: 'mi-proyecto',
    description: 'Un proyecto de ejemplo G360',
    version: '1.2.3',
    dependencies: {},
  });
  fs.writeJsonSync(path.join(dir, 'g360-manifest.json'), {
    name: 'mi-proyecto',
    description: 'Un proyecto de ejemplo G360',
    version: '2.0.0',
  });
  fs.writeFileSync(
    path.join(dir, 'src', 'index.js'),
    `export class App {\n  constructor() {}\n}\nimport { utils } from './utils.js';\n`,
    'utf8',
  );
}

/** Proyecto Python realista: pyproject.toml (flet) + src/main.py (menciona flet) + commercial_engine.py */
function makePyFixture(dir) {
  fs.ensureDirSync(path.join(dir, 'src'));
  fs.ensureDirSync(path.join(dir, 'py', 'src', 'g360_core'));
  fs.writeFileSync(
    path.join(dir, 'pyproject.toml'),
    `[project]\nname = "mi-proyecto-py"\nversion = "0.1.0"\nflet\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'src', 'main.py'),
    `import flet\ndef main():\n    print("hola")\n\nif __name__ == "__main__":\n    main()\n`,
    'utf8',
  );
  fs.writeFileSync(
    path.join(dir, 'py', 'src', 'g360_core', 'commercial_engine.py'),
    `# motor\nfrom typing import List\ndef calculate_prices(precios: List[float]) -> float:\n    return sum(precios)\n`,
    'utf8',
  );
}

describe('docs command', () => {
  beforeEach(() => {
    originalCwd = process.cwd();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-docs-test-'));
    process.chdir(tmpDir);
    captureConsole();
  });

  afterEach(() => {
    restoreConsole();
    process.chdir(originalCwd);
    fs.removeSync(tmpDir);
  });

  describe('nivel invalido', () => {
    it('loguea "Nivel invalido" + niveles disponibles, no lanza y no escribe', async () => {
      const docs = await importDocs();
      let threw = false;
      try {
        await docs('inexistente', { project: '.' });
      } catch {
        threw = true;
      }
      expect(threw).toBe(false);

      const errorOutput = consoleOutput(errorSpy);
      const logOutput = consoleOutput(logSpy);
      expect(errorOutput).toContain('Nivel invalido');
      expect(logOutput).toContain('Niveles disponibles');
      expect(logOutput).toContain('readme');
      expect(logOutput).toContain('all');

      // No se escribio nada
      expect(fs.existsSync(path.join(tmpDir, 'README.md'))).toBe(false);
    });
  });

  describe('directorio inexistente', () => {
    it('loguea "Directorio no encontrado", no lanza y no escribe', async () => {
      const docs = await importDocs();
      let threw = false;
      try {
        await docs('readme', { project: 'no-existe' });
      } catch {
        threw = true;
      }
      expect(threw).toBe(false);

      const errorOutput = consoleOutput(errorSpy);
      expect(errorOutput).toContain('Directorio no encontrado');
      expect(fs.existsSync(path.join(tmpDir, 'README.md'))).toBe(false);
    });
  });

  describe('dryRun', () => {
    it('readme imprime DRY RUN y no crea README.md', async () => {
      const docs = await importDocs();
      makeJsFixture(tmpDir);

      await docs('readme', { project: '.', dryRun: true });

      const output = consoleOutput(logSpy);
      expect(output).toContain('DRY RUN');
      expect(output).toContain('Archivos que se generarian');
      expect(output).toContain('[dry-run] README.md');
      expect(fs.existsSync(path.join(tmpDir, 'README.md'))).toBe(false);
    });

    it('all imprime DRY RUN y no crea ningun archivo', async () => {
      const docs = await importDocs();
      makeJsFixture(tmpDir);

      await docs('all', { project: '.', dryRun: true });

      const output = consoleOutput(logSpy);
      expect(output).toContain('DRY RUN');
      expect(output).toContain('Archivos que se generarian');
      expect(output).toContain('[dry-run] README.md');
      expect(output).toContain('[dry-run] ARCHITECTURE.md');
      expect(fs.existsSync(path.join(tmpDir, 'README.md'))).toBe(false);
      expect(fs.existsSync(path.join(tmpDir, 'ARCHITECTURE.md'))).toBe(false);
      expect(fs.existsSync(path.join(tmpDir, 'docs', 'generated', 'dependencies.mmd'))).toBe(false);
    });
  });

  describe('live readme', () => {
    it('crea README.md con contenido relevante y no vacio', async () => {
      const docs = await importDocs();
      makeJsFixture(tmpDir);

      await docs('readme', { project: '.' });

      const readmePath = path.join(tmpDir, 'README.md');
      expect(fs.existsSync(readmePath)).toBe(true);
      const content = fs.readFileSync(readmePath, 'utf8');
      expect(content.trim().length).toBeGreaterThan(0);
      expect(content).toContain('mi-proyecto');
      expect(content).toContain('Un proyecto de ejemplo G360');
      expect(content).toContain('logotypes/logo-g360-dark.svg');
      expect(content).toContain('powered by G360');
      expect(content).toContain('mermaid');
    });
  });

  describe('live architecture', () => {
    it('crea ARCHITECTURE.md no vacio con secciones reales', async () => {
      const docs = await importDocs();
      makeJsFixture(tmpDir);

      await docs('architecture', { project: '.' });

      const archPath = path.join(tmpDir, 'ARCHITECTURE.md');
      expect(fs.existsSync(archPath)).toBe(true);
      const content = fs.readFileSync(archPath, 'utf8');
      expect(content.trim().length).toBeGreaterThan(0);
      expect(content).toContain('ARCHITECTURE.md');
      expect(content).toContain('Arquitectura General');
      expect(content).toContain('Componentes');
      expect(content).toContain('Flujo de Datos');
      expect(content).toContain('mermaid');
    });
  });

  describe('dependencies y classes (proyecto JS)', () => {
    it('dependencies crea docs/generated/dependencies.mmd con mermaid real', async () => {
      const docs = await importDocs();
      makeJsFixture(tmpDir);

      await docs('dependencies', { project: '.' });

      const depPath = path.join(tmpDir, 'docs', 'generated', 'dependencies.mmd');
      expect(fs.existsSync(depPath)).toBe(true);
      const content = fs.readFileSync(depPath, 'utf8');
      expect(content.trim().length).toBeGreaterThan(0);
      expect(content).toContain('flowchart TD');
      // indice.js importa ./utils (relativo real) -> arista real
      expect(content).toContain('./utils');
    });

    it('classes crea docs/generated/classes.mmd con mermaid real', async () => {
      const docs = await importDocs();
      makeJsFixture(tmpDir);

      await docs('classes', { project: '.' });

      const clsPath = path.join(tmpDir, 'docs', 'generated', 'classes.mmd');
      expect(fs.existsSync(clsPath)).toBe(true);
      const content = fs.readFileSync(clsPath, 'utf8');
      expect(content.trim().length).toBeGreaterThan(0);
      expect(content).toContain('flowchart TD');
      expect(content).toContain('App');
    });
  });

  describe('all', () => {
    it('crea los archivos aplicables y NO los no aplicables (proyecto JS)', async () => {
      const docs = await importDocs();
      makeJsFixture(tmpDir);

      await docs('all', { project: '.' });

      expect(fs.existsSync(path.join(tmpDir, 'README.md'))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, 'ARCHITECTURE.md'))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, 'docs', 'generated', 'dependencies.mmd'))).toBe(true);
      expect(fs.existsSync(path.join(tmpDir, 'docs', 'generated', 'classes.mmd'))).toBe(true);

      // No aplicables para un proyecto web/JS: api, code-graph, business-rules
      expect(fs.existsSync(path.join(tmpDir, 'docs', 'generated', 'api.md'))).toBe(false);
      expect(fs.existsSync(path.join(tmpDir, 'docs', 'generated', 'code_graph.mmd'))).toBe(false);
      expect(fs.existsSync(path.join(tmpDir, 'BUSINESS_RULES.md'))).toBe(false);
    });
  });

  describe('nivel no aplicable', () => {
    it('business-rules sobre proyecto JS sin commercial_engine: salta, sin archivo', async () => {
      const docs = await importDocs();
      makeJsFixture(tmpDir);

      await docs('business-rules', { project: '.' });

      const output = consoleOutput(logSpy);
      expect(output).toContain('commercial_engine.py');
      expect(output).toContain('omite BUSINESS_RULES');
      expect(fs.existsSync(path.join(tmpDir, 'BUSINESS_RULES.md'))).toBe(false);
    });

    it('api sobre proyecto JS sin endpoints: genera api.md basico (comportamiento real)', async () => {
      const docs = await importDocs();
      makeJsFixture(tmpDir);

      await docs('api', { project: '.' });

      const apiPath = path.join(tmpDir, 'docs', 'generated', 'api.md');
      expect(fs.existsSync(apiPath)).toBe(true);
      const content = fs.readFileSync(apiPath, 'utf8');
      // El fixture JS exporta `export class App` -> aparece en el API reference
      expect(content).toContain('App');
      expect(content).toContain('javascript');
    });

    it('business-rules sobre proyecto Python con commercial_engine: crea BUSINESS_RULES.md no vacio', async () => {
      const docs = await importDocs();
      makePyFixture(tmpDir);

      await docs('business-rules', { project: '.' });

      const brPath = path.join(tmpDir, 'BUSINESS_RULES.md');
      expect(fs.existsSync(brPath)).toBe(true);
      const content = fs.readFileSync(brPath, 'utf8');
      expect(content.trim().length).toBeGreaterThan(0);
      expect(content).toContain('commercial_engine');
      expect(content).toContain('Flujo de reglas');
      expect(content).toContain('PRECIO_BASE');
    });
  });
});
