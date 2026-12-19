/**
 * @file signature.test.js
 * @description Tests honestos para el comando signature (web + flet).
 * Usa fs.mkdtemp/fs.remove en tmp, sin vi.mock('fs') ni rutas absolutas de la maquina.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let tmpDir;
const logs = [];
let originalLog;
let originalError;

function captureConsole() {
  originalLog = console.log;
  originalError = console.error;
  console.log = (...args) => logs.push(args.map(String).join(' '));
  console.error = (...args) => logs.push(args.map(String).join(' '));
}
function restoreConsole() {
  console.log = originalLog;
  console.error = originalError;
}

async function runSignature(command, options = {}) {
  captureConsole();
  let out = '';
  try {
    const { signature } = await import('../commands/signature.js');
    await signature(command, { path: tmpDir, ...options });
    out = logs.join('\n');
  } finally {
    restoreConsole();
    logs.length = 0;
  }
  return out;
}

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-signature-test-'));
});

afterEach(async () => {
  await fs.remove(tmpDir);
  restoreConsole();
});

describe('signature command', () => {
  it('comando invalido: loguea "Comando invalido" y comandos disponibles; no lanza', async () => {
    const out = await runSignature('inexistente', {});
    expect(out).toContain('Comando invalido');
    expect(out).toContain('install');
    expect(out).toContain('positions');
  });

  it('positions: imprime posiciones web y flet', async () => {
    const out = await runSignature('positions', {});
    for (const p of ['bottom-right', 'bottom-left', 'bottom-center', 'footer-right', 'footer-left']) {
      expect(out).toContain(p);
    }
    for (const p of ['sidebar', 'footer', 'fixed-bottom', 'header']) {
      expect(out).toContain(p);
    }
  });

  it('install en dir sin proyecto: imprime aviso y no escribe archivos', async () => {
    const out = await runSignature('install', {});
    expect(out).toContain('No se detecto un proyecto web o Flet');
    expect(fs.existsSync(path.join(tmpDir, 'index.html'))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, 'g360-signature'))).toBe(false);
  });

  describe('WEB', () => {
    beforeEach(async () => {
      await fs.writeFile(path.join(tmpDir, 'index.html'), '<html><body></body></html>', 'utf8');
    });

    it('fresh: copia g360-signature/index.js, script local, sin unpkg, componente y estilo bottom-right', async () => {
      const assetContent = await fs.readFile(path.join(__dirname, '..', 'assets', 'signature', 'index.js'), 'utf8');

      await runSignature('install', {});

      const copied = await fs.readFile(path.join(tmpDir, 'g360-signature', 'index.js'), 'utf8');
      expect(copied).toBe(assetContent);

      const html = await fs.readFile(path.join(tmpDir, 'index.html'), 'utf8');
      expect(html).toContain('<script src="g360-signature/index.js"></script>');
      expect(html).not.toContain('unpkg.com');
      expect(html).toContain('<g360-signature mode="powered"');
      expect(html).toContain('position: fixed; bottom: 16px; right: 16px;');
    });

    it('opciones: mode/version/position se reflejan en el HTML', async () => {
      await runSignature('install', { mode: 'own', version: '2.1', position: 'footer-left' });

      const html = await fs.readFile(path.join(tmpDir, 'index.html'), 'utf8');
      expect(html).toContain('mode="own"');
      expect(html).toContain('version="2.1"');
      expect(html).toContain('position: static; float: left;');
    });

    it('reinstall sin force: avisa "ya se encuentra instalado" y no duplica', async () => {
      await runSignature('install', {});
      const out = await runSignature('install', {});

      expect(out).toContain('ya se encuentra instalado');

      const html = await fs.readFile(path.join(tmpDir, 'index.html'), 'utf8');
      const count = (html.match(/<g360-signature/g) || []).length;
      expect(count).toBe(1);
    });

    it('--force con nueva posicion/mode: UNA sola aparicion, script local una vez', async () => {
      await runSignature('install', {});
      await runSignature('install', { force: true, mode: 'own', position: 'footer-right' });

      const html = await fs.readFile(path.join(tmpDir, 'index.html'), 'utf8');
      const compCount = (html.match(/<g360-signature/g) || []).length;
      const scriptCount = (html.match(/g360-signature\/index\.js/g) || []).length;
      const commentCount = (html.match(/<!-- Firma Oficial G360 -->/g) || []).length;
      expect(compCount).toBe(1);
      expect(scriptCount).toBe(1);
      expect(commentCount).toBe(1);
      expect(html).toContain('mode="own"');
      expect(html).toContain('float: right;');
      expect(html).not.toContain('unpkg.com');
    });
  });

  describe('WEB public/', () => {
    const assetIndexPath = path.join(__dirname, '..', 'assets', 'signature', 'index.js');

    beforeEach(async () => {
      await fs.mkdirp(path.join(tmpDir, 'public'));
      await fs.writeFile(path.join(tmpDir, 'index.html'), '<html><body></body></html>', 'utf8');
    });

    it('fresh: copia solo index.js a public/g360-signature.js, sin carpeta g360-signature, script type module', async () => {
      const assetContent = await fs.readFile(assetIndexPath, 'utf8');

      await runSignature('install', {});

      const copied = await fs.readFile(path.join(tmpDir, 'public', 'g360-signature.js'), 'utf8');
      expect(copied).toBe(assetContent);
      expect(fs.existsSync(path.join(tmpDir, 'g360-signature'))).toBe(false);
      expect(fs.existsSync(path.join(tmpDir, 'g360-signature', 'index.js'))).toBe(false);

      const html = await fs.readFile(path.join(tmpDir, 'index.html'), 'utf8');
      expect(html).toContain('<script type="module" src="/g360-signature.js"></script>');
      expect(html).toContain('<g360-signature mode="powered"');
      expect(html).not.toContain('unpkg.com');
      expect(html).not.toContain('g360-signature/index.js');
    });

    it('reinstall sin force: avisa "ya se encuentra instalado" y no duplica script', async () => {
      await runSignature('install', {});
      const out = await runSignature('install', {});

      expect(out).toContain('ya se encuentra instalado');

      const html = await fs.readFile(path.join(tmpDir, 'index.html'), 'utf8');
      const scriptCount = (html.match(/<script type="module" src="\/g360-signature\.js"><\/script>/g) || []).length;
      expect(scriptCount).toBe(1);
    });

    it('--force con nueva posicion: 1 script, 1 componente, public/g360-signature.js presente', async () => {
      await runSignature('install', {});
      await runSignature('install', { force: true, mode: 'own', position: 'footer-left' });

      const html = await fs.readFile(path.join(tmpDir, 'index.html'), 'utf8');
      const compCount = (html.match(/<g360-signature/g) || []).length;
      const scriptCount = (html.match(/<script type="module" src="\/g360-signature\.js"><\/script>/g) || []).length;
      expect(compCount).toBe(1);
      expect(scriptCount).toBe(1);
      expect(html).toContain('mode="own"');
      expect(html).toContain('position: static; float: left;');
      expect(html).not.toContain('unpkg.com');
      expect(fs.existsSync(path.join(tmpDir, 'public', 'g360-signature.js'))).toBe(true);
    });

    it('migracion legacy->public con --force: solo public/g360-signature.js, sin carpeta legacy', async () => {
      const assetContent = await fs.readFile(assetIndexPath, 'utf8');
      // Fixture legacy: carpeta g360-signature/ + bloque legacy en index.html.
      await fs.mkdirp(path.join(tmpDir, 'g360-signature'));
      await fs.writeFile(path.join(tmpDir, 'g360-signature', 'index.js'), '// legacy asset\n', 'utf8');
      await fs.writeFile(
        path.join(tmpDir, 'index.html'),
        '<html>\n<body>\n  <!-- Firma Oficial G360 -->\n  <g360-signature mode="own" style="position: fixed;"></g360-signature>\n  <script src="g360-signature/index.js"></script>\n</body>\n</html>\n',
        'utf8'
      );

      await runSignature('install', { force: true, mode: 'powered' });

      const copied = await fs.readFile(path.join(tmpDir, 'public', 'g360-signature.js'), 'utf8');
      expect(copied).toBe(assetContent);
      expect(fs.existsSync(path.join(tmpDir, 'g360-signature'))).toBe(false);
      expect(fs.existsSync(path.join(tmpDir, 'g360-signature', 'index.js'))).toBe(false);

      const html = await fs.readFile(path.join(tmpDir, 'index.html'), 'utf8');
      const compCount = (html.match(/<g360-signature/g) || []).length;
      const scriptCount = (html.match(/<script type="module" src="\/g360-signature\.js"><\/script>/g) || []).length;
      expect(compCount).toBe(1);
      expect(scriptCount).toBe(1);
      expect(html).toContain('<script type="module" src="/g360-signature.js"></script>');
      expect(html).toContain('<g360-signature mode="powered"');
      expect(html).not.toContain('g360-signature/index.js');
      expect(html).not.toContain('unpkg.com');
    });

    it('--force no borra lineas ajenas ni lineas en blanco del HTML', async () => {
      await fs.writeFile(
        path.join(tmpDir, 'index.html'),
        '<html>\n<!-- nota: no tocar g360-signature -->\n\n<body>\n  <h1>Hola</h1>\n</body>\n</html>\n',
        'utf8'
      );

      await runSignature('install', { force: true, mode: 'powered' });

      const html = await fs.readFile(path.join(tmpDir, 'index.html'), 'utf8');
      expect(html).toContain('<!-- nota: no tocar g360-signature -->');
      // las lineas en blanco del original deben mantenerse (sin colapso agresivo)
      expect(html).toContain('\n\n<body>');
      expect(html).toContain('<script type="module" src="/g360-signature.js"></script>');
      expect(html).toContain('<g360-signature mode="powered"');
    });
  });

  describe('FLET', () => {
    const writeFletFixture = async (dir) => {
      await fs.writeFile(path.join(dir, 'pyproject.toml'), '[project]\nname = "demo"\ndependencies = ["flet"]\n', 'utf8');
      await fs.mkdirp(path.join(dir, 'src'));
      await fs.writeFile(path.join(dir, 'src', 'main.py'), 'import flet as ft\n\ndef main(page: ft.Page):\n    page.add(ft.Text("Hola"))\n\nft.app(target=main)\n', 'utf8');
    };

    it('fresh: crea src/core/components/g360_signature.py, __init__.py y actualiza main.py', async () => {
      const assetContent = await fs.readFile(path.join(__dirname, '..', 'assets', 'signature', 'g360_flet', 'g360_signature.py'), 'utf8');

      await writeFletFixture(tmpDir);
      await runSignature('install', {});

      const widget = await fs.readFile(path.join(tmpDir, 'src', 'core', 'components', 'g360_signature.py'), 'utf8');
      expect(widget).toBe(assetContent);
      expect(fs.existsSync(path.join(tmpDir, 'src', 'core', 'components', '__init__.py'))).toBe(true);

      const main = await fs.readFile(path.join(tmpDir, 'src', 'main.py'), 'utf8');
      expect(main).toContain('from core.components.g360_signature import G360Signature, g360_footer');
      // default/footer usa page.add(g360_footer())
      expect(main).toContain('page.add(g360_footer()');
    });

    it('posicion: insercion real segun posicion y version valida', async () => {
      const cases = [
        { position: 'footer', expect: 'page.add(g360_footer()' },
        { position: 'sidebar', expect: 'sidebar.controls.append(g360_footer(' },
        { position: 'header', expect: 'header.controls.append(G360Signature(mode="powered"' },
        { position: 'fixed-bottom', expect: 'page.overlay.append(G360Signature(mode="powered"' },
      ];
      for (const { position, expect: snippet } of cases) {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), `g360-signature-flet-${position}-`));
        try {
          await writeFletFixture(dir);
          await runSignature('install', { path: dir, position });
          const main = await fs.readFile(path.join(dir, 'src', 'main.py'), 'utf8');
          expect(main).toContain(snippet);
        } finally {
          await fs.remove(dir);
        }
      }

      // version valida: g360_footer(version="2.5") sin coma basura
      const verDir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-signature-flet-ver-'));
      try {
        await writeFletFixture(verDir);
        await runSignature('install', { path: verDir, position: 'footer', version: '2.5' });
        const main = await fs.readFile(path.join(verDir, 'src', 'main.py'), 'utf8');
        expect(main).toContain('g360_footer(version="2.5")');
        expect(main).not.toContain('g360_footer(,');
      } finally {
        await fs.remove(verDir);
      }
    });

    it('reinstall sin force: avisa y no duplica (import 1, uso 1)', async () => {
      await writeFletFixture(tmpDir);
      await runSignature('install', {});
      const out = await runSignature('install', {});

      expect(out).toContain('ya se encuentra instalado');

      const main = await fs.readFile(path.join(tmpDir, 'src', 'main.py'), 'utf8');
      const importCount = (main.match(/from core\.components\.g360_signature/g) || []).length;
      const usoCount = (main.match(/g360_footer\s*\(|G360Signature\s*\(/g) || []).length;
      expect(importCount).toBe(1);
      expect(usoCount).toBe(1);
    });

    it('sin page.add: widget dentro de def main con indent 4, antes de ft.run', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-signature-flet-nopageadd-'));
      try {
        await fs.writeFile(path.join(dir, 'pyproject.toml'), '[project]\ndependencies = ["flet"]\n', 'utf8');
        await fs.mkdirp(path.join(dir, 'src'));
        await fs.writeFile(path.join(dir, 'src', 'main.py'), 'import flet as ft\n\ndef main(page: ft.Page):\n    page.title = "Demo"\n\nft.run(main)\n', 'utf8');

        const out = await runSignature('install', { path: dir });
        expect(out).not.toContain('No se pudo insertar');

        const main = await fs.readFile(path.join(dir, 'src', 'main.py'), 'utf8');
        expect(main).toContain('from core.components.g360_signature import G360Signature, g360_footer');
        expect(main).toContain('    page.title = "Demo"');
        expect(main).toContain('    # Firma G360\n    page.add(g360_footer())');
        // el widget esta antes de ft.run y page.title antes del widget
        const iTitulo = main.indexOf('page.title = "Demo"');
        const iWidget = main.indexOf('page.add(g360_footer())');
        const iRun = main.indexOf('ft.run(main)');
        expect(iTitulo).toBeGreaterThanOrEqual(0);
        expect(iWidget).toBeGreaterThan(iTitulo);
        expect(iRun).toBeGreaterThan(iWidget);
        // sin linea huerfana al final del archivo
        expect(main.trim().split('\n').pop()).not.toMatch(/^\s+page\.add\(/);
      } finally {
        await fs.remove(dir);
      }
    });

    it('sin def page ni page.add: avisa y no deja linea huerfana', async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-signature-flet-nodef-'));
      try {
        await fs.writeFile(path.join(dir, 'pyproject.toml'), '[project]\ndependencies = ["flet"]\n', 'utf8');
        await fs.mkdirp(path.join(dir, 'src'));
        await fs.writeFile(path.join(dir, 'src', 'main.py'), 'import flet as ft\nprint("hola")\n', 'utf8');

        const out = await runSignature('install', { path: dir });
        expect(out).toContain('No se pudo insertar el widget automaticamente');

        const main = await fs.readFile(path.join(dir, 'src', 'main.py'), 'utf8');
        // el import se mantiene, pero no hay llamada ni linea huerfana indentada
        expect(main).toContain('from core.components.g360_signature import G360Signature, g360_footer');
        expect(/^\s+page\.add\(/m.test(main)).toBe(false);
        expect(/^\s+g360_footer\(/m.test(main)).toBe(false);
        expect(/^\s+G360Signature\(/m.test(main)).toBe(false);
      } finally {
        await fs.remove(dir);
      }
    });
  });
});
