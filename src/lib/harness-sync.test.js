/**
 * @file src/lib/harness-sync.test.js
 * @description Tests para harness-sync.js (getHarnessInstallPlan,
 * parseAgentFrontmatter, classifyHomeFindings, checkRepoHarness,
 * checkHomeHarness, HASH_SCHEME, HARNESS_SHARED_DOCS, EXPECTED_ROLES).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  getHarnessInstallPlan,
  HASH_SCHEME,
  EXPECTED_ROLES,
  HARNESS_SHARED_DOCS,
  parseAgentFrontmatter,
  classifyHomeFindings,
  checkRepoHarness,
  checkHomeHarness,
} from './harness-sync.js';
import harnessPin from '../assets/config/harness-pin.json' assert { type: 'json' };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

describe('harness-sync — constantes', () => {
  it('HASH_SCHEME tiene el valor canónico v2', () => {
    expect(HASH_SCHEME).toBe('sha256-utf8-managed-projection-v1');
  });

  it('EXPECTED_ROLES tiene exactamente 10 roles canónicos', () => {
    expect(EXPECTED_ROLES.length).toBe(10);
    expect(EXPECTED_ROLES).toEqual([
      'orchestrator',
      'architect',
      'reviewer',
      'security-auditor',
      'data-specialist',
      'qa-specialist',
      'proposer',
      'evaluator',
      'adversary',
      'guardian',
    ]);
  });

  it('HARNESS_SHARED_DOCS tiene 9 entradas ricas', () => {
    expect(HARNESS_SHARED_DOCS.length).toBe(9);
    const nombres = HARNESS_SHARED_DOCS.map((d) => d.name);
    expect(nombres).toContain('AGENTS.md');
    expect(nombres).toContain('MEMORIA.md');
    // AGENTS.md: preserveIfExists y userOwned
    const agentsDoc = HARNESS_SHARED_DOCS.find((d) => d.name === 'AGENTS.md');
    expect(agentsDoc.preserveIfExists).toBe(true);
    expect(agentsDoc.userOwned).toBe(true);
    // MEMORIA.md: src fuera de shared/
    const memoriaDoc = HARNESS_SHARED_DOCS.find((d) => d.name === 'MEMORIA.md');
    expect(memoriaDoc.srcPathOverride).toBe(true);
    // Ninguna tiene platform: 'cline' (goldfish es condicional aparte)
    expect(HARNESS_SHARED_DOCS.some((d) => d.platform === 'cline')).toBe(false);
  });
});

describe('harness-sync — parseAgentFrontmatter', () => {
  it('parsea frontmatter simple y devuelve strings crudos (sin Number)', () => {
    const text = `---\ndescription: Arquitecto implementador\nmode: subagent\nmodel: nvidia/nemotron#none\nsteps: 40\n---\n\n# Cuerpo`;
    const result = parseAgentFrontmatter(text);
    expect(result).not.toBeNull();
    expect(result.description).toBe('Arquitecto implementador');
    expect(result.mode).toBe('subagent');
    expect(result.model).toBe('nvidia/nemotron#none');
    expect(result.steps).toBe('40'); // string crudo, no Number
    expect(typeof result.steps).toBe('string');
  });

  it('toleró BOM UTF-8 al inicio', () => {
    const text = '\uFEFF---\ndescription: Con BOM\nmode: subagent\n---\n\ncuerpo';
    const result = parseAgentFrontmatter(text);
    expect(result).not.toBeNull();
    expect(result.description).toBe('Con BOM');
  });

  it('toleró CRLF en el bloque de frontmatter (no pierde el último campo)', () => {
    const text = '---\r\ndescription: CRLF\r\nmode: subagent\r\n---\r\n\r\ncuerpo';
    const result = parseAgentFrontmatter(text);
    expect(result).not.toBeNull();
    expect(result.description).toBe('CRLF');
    // El ÚLTIMO campo del bloque no debe perderse por el \r colgante.
    expect(result.mode).toBe('subagent');
  });

  it('CRLF con varios campos: conserva todos incluyendo el último', () => {
    const result = parseAgentFrontmatter('---\r\na: 1\r\nb: 2\r\n---');
    expect(result).toEqual({ a: '1', b: '2' });
  });

  it('devuelve null si no hay bloque --- inicial con cierre', () => {
    expect(parseAgentFrontmatter('# Solo un título\n\ncuerpo')).toBeNull();
    expect(parseAgentFrontmatter('---\nsin cierre\n\ncuerpo')).toBeNull();
    expect(parseAgentFrontmatter('')).toBeNull();
  });

  it('acepta string y Buffer', () => {
    const texto = '---\ndescription: desde buffer\nmode: subagent\n---\n\ncuerpo';
    const desdeString = parseAgentFrontmatter(texto);
    const desdeBuffer = parseAgentFrontmatter(Buffer.from(texto, 'utf8'));
    expect(desdeString).toEqual(desdeBuffer);
  });

  it('throw FRONTMATTER_INVALID_UTF8 para UTF-8 inválido [0xFF,0xFE,0x80]', () => {
    expect(() => parseAgentFrontmatter(Buffer.from([0xFF, 0xFE, 0x80]))).toThrow(
      /FRONTMATTER_INVALID_UTF8/,
    );
  });

  it('no colapsa espacios internos ni aplica Number() a valores', () => {
    const text = '---\nsteps: 40\nmodel: modelo con espacios\n---\n\ncuerpo';
    const result = parseAgentFrontmatter(text);
    expect(result.steps).toBe('40');
    expect(result.model).toBe('modelo con espacios');
    expect(typeof result.steps).toBe('string');
    expect(typeof result.model).toBe('string');
  });

  it('quita solo comillas envolventes', () => {
    const text = `---\ndescription: "con comillas dobles"\nmode: 'con comillas simples'\nsteps: 40\n---\n\ncuerpo`;
    const result = parseAgentFrontmatter(text);
    expect(result.description).toBe('con comillas dobles');
    expect(result.mode).toBe('con comillas simples');
    expect(result.steps).toBe('40');
  });
});

describe('harness-sync — getHarnessInstallPlan', () => {
  let tmpHome;

  beforeEach(async () => {
    tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-harness-plan-'));
  });

  afterEach(async () => {
    await fs.remove(tmpHome);
  });

  it('retorna plan con 4 categorías y planId', () => {
    const plan = getHarnessInstallPlan(tmpHome, { platforms: ['opencode', 'kilo', 'cline'] });
    expect(plan.version).toBe(2);
    expect(plan.hashScheme).toBe('sha256-utf8-managed-projection-v1');
    expect(typeof plan.planId).toBe('string');
    expect(plan.baseDir).toBe(tmpHome);
    const kinds = plan.categories.map((c) => c.kind);
    expect(kinds).toContain('docs-shared');
    expect(kinds).toContain('platform');
    expect(kinds).toContain('prompt-bodies');
    expect(kinds).toContain('configs-user-owned');
  });

  it('docs-shared tiene 9 entradas', () => {
    const plan = getHarnessInstallPlan(tmpHome);
    const docsCat = plan.categories.find((c) => c.kind === 'docs-shared');
    expect(docsCat.entries.length).toBe(9);
  });

  it('platform incluye goldfish.ps1 solo cuando cline está en platforms', () => {
    const planConCline = getHarnessInstallPlan(tmpHome, { platforms: ['cline'] });
    const platformCat = planConCline.categories.find((c) => c.kind === 'platform');
    const nombres = platformCat.entries.map((e) => e.name);
    expect(nombres).toContain('goldfish.ps1');

    const planSinCline = getHarnessInstallPlan(tmpHome, { platforms: ['opencode', 'kilo'] });
    const platformCatSin = planSinCline.categories.find((c) => c.kind === 'platform');
    const nombresSin = platformCatSin.entries.map((e) => e.name);
    expect(nombresSin).not.toContain('goldfish.ps1');
  });

  it('prompt-bodies tiene las entradas del pin (harness-pin.json) y copiedVerbatim false', () => {
    const plan = getHarnessInstallPlan(tmpHome);
    const pbCat = plan.categories.find((c) => c.kind === 'prompt-bodies');
    expect(pbCat.entries.length).toBe(harnessPin.promptBodies);
    for (const e of pbCat.entries) {
      expect(e.copiedVerbatim).toBe(false);
    }
  });

  it('configs-user-owned tiene las 3 rutas USER_OWNED', () => {
    const plan = getHarnessInstallPlan(tmpHome);
    const cuCat = plan.categories.find((c) => c.kind === 'configs-user-owned');
    const nombres = cuCat.entries.map((e) => e.dst);
    expect(nombres).toContain('.agents/AGENTS.md');
    expect(nombres).toContain('.config/opencode/opencode.json');
    expect(nombres).toContain('.config/kilo/kilo.jsonc');
    for (const e of cuCat.entries) {
      expect(e.userOwned).toBe(true);
    }
  });
});

describe('harness-sync — classifyHomeFindings', () => {
  it('clasifica managed, userOwned, orphans y missing', () => {
    const plan = getHarnessInstallPlan('/tmp/fake-home', {
      platforms: ['opencode', 'kilo', 'cline'],
    });
    const homeFiles = [
      '.agents/HANDOFF.md',
      '.agents/AGENTS.md',
      '.config/opencode/opencode.json',
      '.config/kilo/kilo.jsonc',
      '.archivos/azar.txt',
    ];
    const result = classifyHomeFindings(homeFiles, plan);
    expect(result.managed).toContain('.agents/HANDOFF.md');
    expect(result.userOwned).toContain('.agents/AGENTS.md');
    expect(result.userOwned).toContain('.config/opencode/opencode.json');
    expect(result.userOwned).toContain('.config/kilo/kilo.jsonc');
    expect(result.orphans).toContain('.archivos/azar.txt');
  });
});

describe('harness-sync — checkRepoHarness', () => {
  it('retorna ok:true en el repo real (tiene prompts + shared + agents)', async () => {
    const result = await checkRepoHarness(ROOT);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('retorna PROMPTS_DIR_MISSING si falta src/assets/contract/prompts', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-noprompts-'));
    try {
      const result = await checkRepoHarness(tmp);
      expect(result.ok).toBe(false);
      expect(result.errors.some((e) => e.code === 'PROMPTS_DIR_MISSING')).toBe(true);
    } finally {
      await fs.remove(tmp);
    }
  });
});

describe('harness-sync — checkHomeHarness', () => {
  let tmpHome;

  beforeEach(async () => {
    tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), 'g360-home-harness-'));
  });

  afterEach(async () => {
    await fs.remove(tmpHome);
  });

  it('retorna MANIFEST_MISSING cuando no hay .agents/.manifest.json', async () => {
    const result = await checkHomeHarness(tmpHome);
    expect(result.exitCode).toBe(0);
    expect(result.warnings.some((w) => w.code === 'MANIFEST_MISSING')).toBe(true);
    expect(result.manifest).toBeNull();
  });

  it('detecta MANIFEST_LEGACY para manifest v1', async () => {
    const agentsDir = path.join(tmpHome, '.agents');
    await fs.ensureDir(agentsDir);
    await fs.writeJson(
      path.join(agentsDir, '.manifest.json'),
      { version: '1.0.0', createdAt: '2026-01-01T00:00:00Z', files: [] },
      { spaces: 2 },
    );
    const result = await checkHomeHarness(tmpHome);
    expect(result.warnings.some((w) => w.code === 'MANIFEST_LEGACY')).toBe(true);
    expect(result.exitCode).toBe(0);
  });
});
