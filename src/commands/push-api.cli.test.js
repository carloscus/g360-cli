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
