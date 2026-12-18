/**
 * @file kit.test.js
 * @description Tests estáticos del kit web G360 (sin DOM/browser real):
 *   - kit.json con 8 componentes y campos requeridos
 *   - cada archivo del kit existe y registra su custom element
 *   - ningún archivo del kit tiene colores literales (design-lint: 0 críticos
 *     ni importantes)
 *   - todo var() empieza con --g360-
 *   - API mínima mencionada por componente
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { analyzeContent, SEVERITY } from '../../lib/design-lint.js';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const KIT_DIR = path.join(ROOT, 'src', 'assets', 'kit');
const WEB_DIR = path.join(KIT_DIR, 'web');
function kitFile(rel) { return path.join(KIT_DIR, rel); }

const COMPONENTS = [
  { id: 'AppShell', tag: 'g360-app-shell', file: 'web/app-shell.js' },
  { id: 'PageHeader', tag: 'g360-page-header', file: 'web/page-header.js' },
  { id: 'KpiCard', tag: 'g360-kpi-card', file: 'web/kpi-card.js' },
  { id: 'DataTable', tag: 'g360-data-table', file: 'web/data-table.js' },
  { id: 'FormSet', tag: 'g360-form-set', file: 'web/form-set.js' },
  { id: 'Modal', tag: 'g360-modal', file: 'web/modal.js' },
  { id: 'Toast', tag: 'g360-toast', file: 'web/toast.js' },
  { id: 'States', tag: 'g360-states', file: 'web/states.js' },
];

const REQUIRED_PROPS = ['id', 'tag', 'file', 'props'];
const API_MIN_BY_COMPONENT = {
  AppShell: ['nav', 'brand', 'activeId', 'footerSignature'],
  PageHeader: ['title', 'subtitle', 'actions', 'breadcrumb'],
  KpiCard: ['label', 'value', 'delta', 'trend', 'hint'],
  DataTable: ['columns', 'rows', 'filters', 'onExport', 'loading', 'emptyText'],
  FormSet: ['fields', 'onSubmit', 'submitLabel'],
  Modal: ['open', 'title', 'onClose'],
  Toast: ['message', 'kind', 'duration'],
  States: ['EmptyState', 'LoadingOverlay', 'ErrorState'],
};

function readKitJson() {
  return fs.readJsonSync(path.join(KIT_DIR, 'kit.json'));
}

describe('kit.json', () => {
  it('tiene kitVersion, tokenSchema y stack', () => {
    const kit = readKitJson();
    expect(kit.kitVersion).toBe('1.0.0');
    expect(kit.tokenSchema).toBe('2.0');
    expect(kit.stack).toBe('web');
  });

  it('tiene exactamente 8 componentes con campos requeridos', () => {
    const kit = readKitJson();
    expect(Array.isArray(kit.components)).toBe(true);
    expect(kit.components.length).toBe(8);
    for (const comp of kit.components) {
      for (const p of REQUIRED_PROPS) {
        expect(comp[p], `componente ${comp.id} falta '${p}'`).toBeDefined();
      }
      expect(Array.isArray(comp.props)).toBe(true);
      expect(comp.props.length).toBeGreaterThan(0);
    }
  });

  it('los tags son los esperados y únicos', () => {
    const kit = readKitJson();
    const tags = kit.components.map((c) => c.tag);
    const expected = COMPONENTS.map((c) => c.tag);
    expect(tags.sort()).toEqual(expected.sort());
    expect(new Set(tags).size).toBe(tags.length);
  });
});

describe('archivos del kit existen y registran su custom element', () => {
  for (const c of COMPONENTS) {
    it(`${c.id}: ${c.file} existe`, () => {
      expect(fs.existsSync(kitFile(c.file))).toBe(true);
    });

    it(`${c.id}: registra custom element ${c.tag}`, () => {
      const content = fs.readFileSync(kitFile(c.file), 'utf8');
      expect(content).toContain(`customElements.define('${c.tag}'`);
    });

    it(`${c.id}: API mínima mencionada`, () => {
      const content = fs.readFileSync(kitFile(c.file), 'utf8');
      const api = API_MIN_BY_COMPONENT[c.id];
      for (const token of api) {
        expect(content).toContain(token);
      }
    });
  }
});

describe('kit: sin colores literales (design-lint)', () => {
  const allowed = new Set(['0', '1px', '50%', '100%', 'auto']);

  for (const c of COMPONENTS) {
    it(`${c.id}: 0 críticos y 0 importantes`, () => {
      const content = fs.readFileSync(kitFile(c.file), 'utf8');
      const findings = analyzeContent(content, '.js');
      const critical = findings.filter((f) => f.severity === SEVERITY.CRITICAL);
      const important = findings.filter((f) => f.severity === SEVERITY.IMPORTANT);
      expect(critical.length).toBe(0);
      expect(important.length).toBe(0);
    });

    it(`${c.id}: todo var() empieza con --g360-`, () => {
      const content = fs.readFileSync(kitFile(c.file), 'utf8');
      const varRe = /var\(\s*--([a-zA-Z0-9_-]+)/g;
      let match;
      while ((match = varRe.exec(content)) !== null) {
        expect(match[1].startsWith('g360-'),
          `${c.file}: var(--${match[1]}) no es un token --g360-*`).toBe(true);
      }
    });

    it(`${c.id}: no usa hex/rgb/named colors literales fuera de var()`, () => {
      const content = fs.readFileSync(kitFile(c.file), 'utf8');
      const findings = analyzeContent(content, '.js');
      const colorLit = findings.filter(
        (f) => f.rule === 'no-literal-color' && f.severity === SEVERITY.CRITICAL
      );
      expect(colorLit.length).toBe(0);
    });
  }
});

describe('shared styles module', () => {
  it('g360-kit.css.js existe y solo usa var(--g360-*) / valores permitidos', () => {
    const content = fs.readFileSync(path.join(WEB_DIR, 'g360-kit.css.js'), 'utf8');
    const findings = analyzeContent(content, '.js');
    const critical = findings.filter((f) => f.severity === SEVERITY.CRITICAL);
    const important = findings.filter((f) => f.severity === SEVERITY.IMPORTANT);
    expect(critical.length).toBe(0);
    expect(important.length).toBe(0);
    // debe exportar css
    expect(content).toContain('export const css');
  });
});

describe('README', () => {
  it('existe y documenta property binding y hexágono de tokens', () => {
    const content = fs.readFileSync(path.join(WEB_DIR, 'README.md'), 'utf8');
    const lower = content.toLowerCase();
    expect(lower).toContain('property binding');
    expect(lower).toContain('hexágono de tokens');
  });
});
