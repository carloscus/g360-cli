/**
 * @file src/commands/push-api.cli.test.js
 * @description Tests de H-01: normalización de opciones camelCase (Commander
 * v14 entrega --ff-main -> options.ffMain, etc.) vs kebab-case (contrato
 * pushApi / tests directos). Sin red: gh mockeado y Commander local de
 * prueba. pushApi acepta AMBAS formas sin cambiar el contrato kebab.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { Command } from 'commander';

const ghMock = { ghUser: vi.fn(), ghApi: vi.fn() };
vi.mock('../lib/apipush/gh-shell.js', () => ({
  ghApi: (...args) => ghMock.ghApi(...args),
  ghUser: (...args) => ghMock.ghUser(...args),
  redactToken: (t) => t,
}));

import { pushApi, normalizePushApiOptions } from './push-api.js';

let cwd;
const tmpDirs = [];

function git(args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).toString('utf8').trim();
}
function commit(message) {
  execFileSync('git', ['commit', '-m', message, '--allow-empty'], { cwd, stdio: 'pipe' });
}
async function setupRepo(branchName = 'feature/x') {
  execFileSync('git', ['init', '-b', 'main'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'T'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/o/r.git'], { cwd, stdio: 'pipe' });
  commit('initial');
  if (branchName && branchName !== 'main') {
    execFileSync('git', ['checkout', '-b', branchName], { cwd, stdio: 'pipe' });
    commit('A');
    commit('B');
  }
  execFileSync('git', ['checkout', 'main'], { cwd, stdio: 'pipe' });
  const mainSha = git(['rev-parse', 'main']);
  let featSha = mainSha;
  if (branchName && branchName !== 'main') {
    featSha = git(['rev-parse', branchName]);
    execFileSync('git', ['update-ref', `refs/remotes/origin/${branchName}`, featSha], { cwd, stdio: 'pipe' });
  }
  execFileSync('git', ['update-ref', 'refs/remotes/origin/main', mainSha], { cwd, stdio: 'pipe' });
  if (branchName && branchName !== 'main') {
    execFileSync('git', ['checkout', branchName], { cwd, stdio: 'pipe' });
  }
  return { mainSha, featSha };
}

beforeEach(() => {
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-cli-test-'));
  tmpDirs.push(cwd);
  ghMock.ghUser.mockResolvedValue({ login: 'user' });
  ghMock.ghApi.mockReset();
});

afterEach(async () => {
  for (const d of tmpDirs) await fs.remove(d);
});

describe('normalizePushApiOptions (H-01)', () => {
  it('completa claves kebab desde camelCase sin sobrescribir kebab definido', () => {
    const out = normalizePushApiOptions({
      ffMain: true,
      allowMain: true,
      auditFile: '/tmp/audit.jsonl',
      prTitle: 't',
      prBody: 'b',
      noVerify: true,
      noPr: false,
    });
    expect(out['ff-main']).toBe(true);
    expect(out['allow-main']).toBe(true);
    expect(out['audit-file']).toBe('/tmp/audit.jsonl');
    expect(out['pr-title']).toBe('t');
    expect(out['pr-body']).toBe('b');
    expect(out['no-verify']).toBe(true);
    expect(out['no-pr']).toBe(false);
  });

  it('no sobrescribe kebab ya definido cuando camel también viene', () => {
    const out = normalizePushApiOptions({ 'ff-main': true, ffMain: false });
    expect(out['ff-main']).toBe(true);
  });

  it('no muta el original y deja undefined las no provistas', () => {
    const origen = { ffMain: true };
    const out = normalizePushApiOptions(origen);
    expect(origen['ff-main']).toBeUndefined();
    expect(out['ff-main']).toBe(true);
    expect(out['allow-main']).toBeUndefined();
    expect(out.ffMain).toBe(true);
  });
});

describe('cableado camelCase vía Commander (H-01)', () => {
  it('Commander local expone camelCase y el normalizador completa kebab', () => {
    const program = new Command();
    program
      .exitOverride(() => {}) // evitar process.exit en errores/--help
      .option('--ff-main', 'avanzar main')
      .option('--allow-main', 'permitir main')
      .option('--audit-file <ruta>', 'audit')
      .option('--pr-title <texto>', 'titulo')
      .option('--pr-body <texto>', 'cuerpo')
      .option('--no-verify', 'omitir verify')
      .option('--no-pr', 'no PR');
    program.parse(
      ['--ff-main', '--allow-main', '--audit-file', '/tmp/a.jsonl', '--pr-title', 't', '--pr-body', 'b', '--no-verify', '--no-pr'],
      { from: 'user' },
    );
    const opts = program.opts();
    // commander v14 (sin optsUseLowerCase): long options en camelCase.
    expect(opts.ffMain).toBe(true);
    expect(opts.allowMain).toBe(true);
    expect(opts.auditFile).toBe('/tmp/a.jsonl');
    expect(opts.prTitle).toBe('t');
    expect(opts.prBody).toBe('b');

    const normalized = normalizePushApiOptions(opts);
    expect(normalized['ff-main']).toBe(true);
    expect(normalized['allow-main']).toBe(true);
    expect(normalized['audit-file']).toBe('/tmp/a.jsonl');
    expect(normalized['pr-title']).toBe('t');
    expect(normalized['pr-body']).toBe('b');
  });
});

describe('pushApi con camelCase directo (H-01)', () => {
  it('--ff-main + --allow-main camelCase en dry-run JSON da ffMain {from,to} y allowMain true', async () => {
    setupRepo();
    const originMain = git(['rev-parse', 'refs/remotes/origin/main']);
    const head = git(['rev-parse', 'HEAD']);
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const code = await pushApi({
        dir: cwd,
        repo: 'o/r',
        json: true,
        noVerify: true,
        reason: 'test',
        ffMain: true,
        allowMain: true,
      });
      expect(code).toBe(0);
      // ghUser mockeado (sin red); ghApi no se llama en dry-run.
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      const stdout = logSpy.mock.calls.map((args) => String(args[0])).join('\n');
      const planDoc = JSON.parse(stdout);
      expect(planDoc.ffMain).toEqual({ from: originMain, to: head });
      expect(planDoc.allowMain).toBe(true);
    } finally {
      logSpy.mockRestore();
    }
  });
});

describe('Commander --merge (Q-024b)', () => {
  it('--merge sin valor → true', () => {
    const program = new Command();
    program.exitOverride(() => {}).option('--merge [metodo]', 'mergear PR');
    program.parse(['--merge'], { from: 'user' });
    expect(program.opts().merge).toBe(true);
  });

  it('--merge squash → "squash"', () => {
    const program = new Command();
    program.exitOverride(() => {}).option('--merge [metodo]', 'mergear PR');
    program.parse(['--merge', 'squash'], { from: 'user' });
    expect(program.opts().merge).toBe('squash');
  });

  it('--merge rebase → "rebase"', () => {
    const program = new Command();
    program.exitOverride(() => {}).option('--merge [metodo]', 'mergear PR');
    program.parse(['--merge', 'rebase'], { from: 'user' });
    expect(program.opts().merge).toBe('rebase');
  });

  it('--merge no pasado → undefined', () => {
    const program = new Command();
    program.exitOverride(() => {}).option('--merge [metodo]', 'mergear PR');
    program.parse([], { from: 'user' });
    expect(program.opts().merge).toBeUndefined();
  });
});

describe('pushApi --merge pre-condiciones (Q-024b)', () => {
  beforeEach(() => {
    ghMock.ghUser.mockClear();
    ghMock.ghApi.mockClear();
  });

  it('--merge en dry-run se permite: exit 0, sin escrituras, JSON merge:merge', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    const auditFile = path.join(cwd, 'audit.jsonl');
    ghMock.ghUser.mockClear();
    ghMock.ghApi.mockClear();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', json: true, merge: true, noVerify: true, reason: 'test', 'audit-file': auditFile });
      expect(code).toBe(0);
      // ghUser sí se llama (preflight identidad), ghApi no (dry-run, sin escrituras).
      expect(ghMock.ghUser).toHaveBeenCalled();
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      // Sin audit en dry-run.
      expect(fs.existsSync(auditFile)).toBe(false);
      const stdout = logSpy.mock.calls.map((args) => String(args[0])).join('\n');
      const planDoc = JSON.parse(stdout);
      expect(planDoc.merge).toBe('merge');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('--merge en dry-run no-json emite intención sin escrituras', async () => {
    setupRepo();
    const mainSha = git(['rev-parse', 'refs/remotes/origin/main']);
    ghMock.ghUser.mockClear();
    ghMock.ghApi.mockClear();
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', merge: 'squash', noVerify: true, reason: 'test' });
      expect(code).toBe(0);
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      const stdout = logSpy.mock.calls.map((args) => String(args[0])).join('\n');
      expect(stdout).toContain('--merge: se mergeará el PR con método squash tras publicar y verificar la rama.');
    } finally {
      logSpy.mockRestore();
    }
  });

  const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');

  it('--merge con --no-pr: exit 1, mensaje exacto, 0 llamadas API, sin audit', async () => {
    setupRepo();
    const auditFile = path.join(cwd, 'audit-no-pr.jsonl');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, merge: true, 'no-pr': true, noVerify: true, reason: 'test', 'audit-file': auditFile });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => stripAnsi(String(args[0]))).join(' ');
      expect(joined).toContain('❌ --merge requiere PR y no se puede combinar con --no-pr.');
      expect(ghMock.ghUser).not.toHaveBeenCalled();
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      expect(fs.existsSync(auditFile)).toBe(false);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--merge con --ff-main: exit 1, mensaje exacto, 0 llamadas API, sin audit', async () => {
    setupRepo();
    const auditFile = path.join(cwd, 'audit-ff-main.jsonl');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, merge: true, 'ff-main': true, noVerify: true, reason: 'test', 'audit-file': auditFile });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => stripAnsi(String(args[0]))).join(' ');
      expect(joined).toContain('❌ --merge y --ff-main son mutuamente excluyentes: ambos mueven main.');
      expect(ghMock.ghUser).not.toHaveBeenCalled();
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      expect(fs.existsSync(auditFile)).toBe(false);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--merge con --base develop (F-01): exit 1, mensaje exacto, 0 llamadas API, sin audit', async () => {
    setupRepo('develop');
    const auditFile = path.join(cwd, 'audit-f01.jsonl');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, branch: 'develop', base: 'develop', merge: true, noVerify: true, reason: 'test', 'audit-file': auditFile });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => stripAnsi(String(args[0]))).join(' ');
      expect(joined).toContain('❌ --merge requiere --base main (la verificación y el tracking solo soportan main).');
      expect(ghMock.ghUser).not.toHaveBeenCalled();
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      expect(fs.existsSync(auditFile)).toBe(false);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--merge método inválido: exit 1, mensaje exacto, 0 llamadas API, sin audit', async () => {
    setupRepo();
    const auditFile = path.join(cwd, 'audit-invalid.jsonl');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, merge: 'ff', noVerify: true, reason: 'test', 'audit-file': auditFile });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => stripAnsi(String(args[0]))).join(' ');
      expect(joined).toContain('❌ --merge acepta solo merge|squash|rebase (recibido "ff").');
      expect(ghMock.ghUser).not.toHaveBeenCalled();
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      expect(fs.existsSync(auditFile)).toBe(false);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--merge en rama efectiva main sin --branch (F-02): exit 1, 0 llamadas API', async () => {
    setupRepo(); // HEAD en feature/x, no en main
    // Forzar HEAD a main para probar F-02.
    execFileSync('git', ['checkout', 'main'], { cwd, stdio: 'pipe' });
    const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, merge: true, noVerify: true, reason: 'test' });
    expect(code).toBe(1);
    expect(ghMock.ghUser).not.toHaveBeenCalled();
    expect(ghMock.ghApi).not.toHaveBeenCalled();
  });

  it('--merge con --branch master (F-10): exit 1, 0 llamadas API', async () => {
    setupRepo('main'); // crea main
    execFileSync('git', ['branch', 'master'], { cwd, stdio: 'pipe' });
    const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, branch: 'master', base: 'main', merge: true, noVerify: true, reason: 'test' });
    expect(code).toBe(1);
    expect(ghMock.ghUser).not.toHaveBeenCalled();
    expect(ghMock.ghApi).not.toHaveBeenCalled();
  });

  it('--merge con --allow-main: exit 1, mensaje exacto, 0 llamadas API, sin audit', async () => {
    setupRepo();
    const auditFile = path.join(cwd, 'audit-allow-main.jsonl');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, merge: true, 'allow-main': true, noVerify: true, reason: 'test', 'audit-file': auditFile });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => stripAnsi(String(args[0]))).join(' ');
      expect(joined).toContain('❌ --merge no se puede combinar con --allow-main ni publicar --branch main: la publicación directa de main no tiene PR.');
      expect(ghMock.ghUser).not.toHaveBeenCalled();
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      expect(fs.existsSync(auditFile)).toBe(false);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('--merge con --branch main: exit 1, mensaje exacto, 0 llamadas API, sin audit', async () => {
    setupRepo();
    const auditFile = path.join(cwd, 'audit-branch-main.jsonl');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const code = await pushApi({ dir: cwd, repo: 'o/r', apply: true, merge: true, branch: 'main', base: 'main', noVerify: true, reason: 'test', 'audit-file': auditFile });
      expect(code).toBe(1);
      const joined = errSpy.mock.calls.map((args) => stripAnsi(String(args[0]))).join(' ');
      expect(joined).toContain('❌ --merge no se puede combinar con --allow-main ni publicar --branch main: la publicación directa de main no tiene PR.');
      expect(ghMock.ghUser).not.toHaveBeenCalled();
      expect(ghMock.ghApi).not.toHaveBeenCalled();
      expect(fs.existsSync(auditFile)).toBe(false);
    } finally {
      errSpy.mockRestore();
    }
  });
});
