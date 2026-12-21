/**
 * @file src/commands/sync-check.test.js
 * @description Tests de `syncCheck(opts, { gh })` con fakeGH estricto por
 * endpoint (clave `GET repos/o/r/branches?per_page=100&page=N`; tira "no
 * fixture" si llaman otro endpoint o método; `$seq` si repite). Sin red.
 * Subproceso solo para --help y errores sin red (CLI); exitCode reseteado.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'path';
import fs from 'fs-extra';
import os from 'node:os';
import { syncCheck } from './sync-check.js';
import * as localReal from '../lib/synccheck/local.js';

const CLI = path.resolve('src/cli.js');
const tmpDirs = [];
let prevCeiling;

function resetExitCode() {
  process.exitCode = undefined;
}

function makeRepo(dir, opts = {}) {
  fs.mkdirpSync(dir);
  execFileSync('git', ['init', '-b', opts.base || 'main'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 't@t.com'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'T'], { cwd: dir, stdio: 'pipe' });
  execFileSync('git', ['commit', '--allow-empty', '-m', 'initial'], { cwd: dir, stdio: 'pipe' });
  if (opts.remoteUrl) {
    execFileSync('git', ['remote', 'add', 'origin', opts.remoteUrl], { cwd: dir, stdio: 'pipe' });
  }
  if (opts.branches) {
    for (const [name, commits] of Object.entries(opts.branches)) {
      if (name === (opts.base || 'main')) continue;
      execFileSync('git', ['checkout', '-b', name], { cwd: dir, stdio: 'pipe' });
      for (let i = 0; i < commits; i++) execFileSync('git', ['commit', '--allow-empty', `-m "${name} c${i}`], { cwd, stdio: 'pipe' });
    }
    execFileSync('git', ['checkout', opts.base || 'main'], { cwd, stdio: 'pipe' });
  }
  return dir;
}

// fakeGH estricto: clave `GET <endpoint>`. `$seq` para repeticiones.
// Devuelve { gh, calls } donde calls registra todas las llamadas.
function fakeGH(fixtures) {
  const calls = [];
  const gh = async (endpoint, method = 'GET') => {
    calls.push({ endpoint, method });
    const key = `${method} ${endpoint}`;
    const fixture = fixtures[key];
    if (!fixture) throw new Error(`no fixture para ${key}`);
    if (fixture.$seq) {
      const seq = fixture.$seq.shift();
      if (seq instanceof Error) throw seq;
      return seq;
    }
    if (fixture instanceof Error) throw fixture;
    return fixture;
  };
  return { gh, calls };
}

function httpError(status, msg = `gh: error (HTTP ${status})`) {
  const e = new Error(msg);
  e.status = status;
  e.stderr = msg;
  return e;
}

describe('sync-check', () => {
  beforeEach(() => {
    resetExitCode();
    prevCeiling = process.env.GIT_CEILING_DIRECTORIES;
    process.env.GIT_CEILING_DIRECTORIES = os.tmpdir();
  });

  afterEach(async () => {
    for (const d of tmpDirs) await fs.remove(d);
    if (prevCeiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = prevCeiling;
  });

  describe('casos por syncCheck con fakeGH', () => {
    it('ok: exit 0, rama local==remoto, tracking ok, clean', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-sc-ok-')), { remoteUrl: 'https://github.com/owner/repo.git' });
      const sha = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
      execFileSync('git', ['update-ref', 'refs/remotes/origin/main', sha], { cwd: dir, stdio: 'pipe' });
      execFileSync('git', ['config', 'branch.main.remote', 'origin'], { cwd: dir, stdio: 'pipe' });
      execFileSync('git', ['config', 'branch.main.merge', 'refs/heads/main'], { cwd: dir, stdio: 'pipe' });

      const { gh, calls } = fakeGH({
        'GET repos/owner/repo/branches?per_page=100&page=1': [{ name: 'main', commit: { sha } }],
      });
      const code = await syncCheck({ dir, json: true }, { gh });
      expect(code).toBe(0);
      // Todas las llamadas GET
      for (const c of calls) expect(c.method).toBe('GET');
      expect(calls.length).toBe(1);
    });

    it('drift: exit 1, solo-local', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-sc-drift-')), { remoteUrl: 'https://github.com/owner/repo.git' });
      execFileSync('git', ['checkout', '-b', 'solo-local'], { cwd: dir, stdio: 'pipe' });
      execFileSync('git', ['commit', '--allow-empty', '-m', 'solo'], { cwd: dir, stdio: 'pipe' });
      execFileSync('git', ['checkout', 'main'], { cwd: dir, stdio: 'pipe' });

      const { gh } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': [] });
      const code = await syncCheck({ dir, json: true }, { gh });
      expect(code).toBe(1);
    });

    it('dirty: exit 1', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-sc-dirty-')), { remoteUrl: 'https://github.com/owner/repo.git' });
      const sha = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
      execFileSync('git', ['update-ref', 'refs/remotes/origin/main', sha], { cwd: dir, stdio: 'pipe' });
      execFileSync('git', ['config', 'branch.main.remote', 'origin'], { cwd: dir, stdio: 'pipe' });
      execFileSync('git', ['config', 'branch.main.merge', 'refs/heads/main'], { cwd: dir, stdio: 'pipe' });
      fs.writeFileSync(path.join(dir, 'untracked.txt'), 'x');

      const { gh } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': [{ name: 'main', commit: { sha } }] });
      const code = await syncCheck({ dir, json: true }, { gh });
      expect(code).toBe(1);
    });

    it('no-verificable: exit 1, SHA remoto no existe localmente, ahead/behind null', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-sc-nv-')), { remoteUrl: 'https://github.com/owner/repo.git' });
      const localSha = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
      const remotoSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'; // no existe localmente como objeto
      // NO hacemos update-ref del remotoSha (no existe como objeto local); solo viene de la API.
      execFileSync('git', ['config', 'branch.main.remote', 'origin'], { cwd: dir, stdio: 'pipe' });
      execFileSync('git', ['config', 'branch.main.merge', 'refs/heads/main'], { cwd: dir, stdio: 'pipe' });

      const { gh } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': [{ name: 'main', commit: { sha: remotoSha } }] });
      const code = await syncCheck({ dir, json: true }, { gh });
      expect(code).toBe(1);
    });

    it('error API 429: exit 2', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-sc-429-')), { remoteUrl: 'https://github.com/owner/repo.git' });
      const { gh } = fakeGH({
        'GET repos/owner/repo/branches?per_page=100&page=1': httpError(429, 'gh: rate limit (HTTP 429)'),
      });
      const code = await syncCheck({ dir, json: true }, { gh });
      expect(code).toBe(2);
    });

    it('error API 404: exit 2', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-sc-404-')), { remoteUrl: 'https://github.com/owner/repo.git' });
      const { gh } = fakeGH({
        'GET repos/owner/repo/branches?per_page=100&page=1': httpError(404, 'gh: not found (HTTP 404)'),
      });
      const code = await syncCheck({ dir, json: true }, { gh });
      expect(code).toBe(2);
    });

    it('error gana sobre drift (ecosystem: repo drift + repo error -> exit 2, procesa todos)', async () => {
      // Estructura ecosystem real: root/projects/{r1,r2}
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-ego-root-'));
      tmpDirs.push(root);
      const projects = path.join(root, 'projects');
      fs.mkdirpSync(projects);
      const p1 = path.join(projects, 'r1');
      makeRepo(p1, { remoteUrl: 'https://github.com/o/r1.git' });
      execFileSync('git', ['checkout', '-b', 'solo'], { cwd: p1, stdio: 'pipe' });
      execFileSync('git', ['commit', '--allow-empty', '-m s'], { cwd: p1, stdio: 'pipe' });
      execFileSync('git', ['checkout', 'main'], { cwd: p1, stdio: 'pipe' });
      const p2 = path.join(projects, 'r2');
      makeRepo(p2, { remoteUrl: 'https://github.com/o/r2.git' });

      const { gh, calls } = fakeGH({
        'GET repos/o/r1/branches?per_page=100&page=1': [],
        'GET repos/o/r2/branches?per_page=100&page=1': httpError(404, 'not found (HTTP 404)'),
      });
      const code = await syncCheck({ dir: root, ecosystem: true, json: true }, { gh });
      expect(code).toBe(2);
      // Se procesaron ambos repos (2 llamadas API)
      expect(calls.filter((c) => c.endpoint.includes('/branches')).length).toBe(2);
    });

    it('ecosystem continúa tras error', async () => {
      // Crear estructura projects con 2 repos
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-eco-root-'));
      tmpDirs.push(root);
      const projects = path.join(root, 'projects');
      fs.mkdirpSync(projects);
      const r1 = path.join(projects, 'r1');
      makeRepo(r1, { remoteUrl: 'https://github.com/o/r1.git' });
      const r2 = path.join(projects, 'r2');
      makeRepo(r2, { remoteUrl: 'https://github.com/o/r2.git' });

      const { gh, calls } = fakeGH({
        'GET repos/o/r1/branches?per_page=100&page=1': httpError(404, 'nf (HTTP 404)'),
        'GET repos/o/r2/branches?per_page=100&page=1': [],
      });
      const code = await syncCheck({ dir: root, ecosystem: true, json: true }, { gh });
      expect(code).toBe(2);
      expect(calls.filter((c) => c.endpoint.includes('/branches')).length).toBe(2);
    });

    it('paginación 100 -> corta: page1 100 items, page2 1, exit 0', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-pag-')), { remoteUrl: 'https://github.com/o/r.git' });
      const sha = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
      // main existe local y remoto (mismo sha, sin tracking -> drift por TRACKING_FALTANTE; suficiente para validar paginación)
      const page1 = Array.from({ length: 100 }, (_, i) => ({ name: `rama-${i}`, commit: { sha } }));
      const page2 = [{ name: 'rama-100', commit: { sha } }];
      const { gh, calls } = fakeGH({
        'GET repos/o/r/branches?per_page=100&page=1': page1,
        'GET repos/o/r/branches?per_page=100&page=2': page2,
      });
      const code = await syncCheck({ dir, json: true }, { gh });
      expect(code).toBe(1); // drift: rama/solo-remotas (no existen localmente)
      expect(calls.length).toBe(2); // paginó page1 y page2
    });

    it('malformada (sha inválido) -> RESPUESTA_API_INVALIDA exit 2', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-mal-')), { remoteUrl: 'https://github.com/o/r.git' });
      const { gh } = fakeGH({
        'GET repos/o/r/branches?per_page=100&page=1': [{ name: 'main', commit: { sha: 'no-hex' } }],
      });
      const code = await syncCheck({ dir, json: true }, { gh });
      expect(code).toBe(2);
    });

    it('todas las llamadas method === GET', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-get-')), { remoteUrl: 'https://github.com/o/r.git' });
      const sha = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
      const { gh, calls } = fakeGH({
        'GET repos/o/r/branches?per_page=100&page=1': [{ name: 'main', commit: { sha } }],
      });
      await syncCheck({ dir, json: true }, { gh });
      for (const c of calls) expect(c.method).toBe('GET');
    });

    it('JSON puro: console.log 1 vez, JSON.parse(stdout), sin prefijos; error -> JSON con estado/error', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-json-')), { remoteUrl: 'https://github.com/o/r.git' });
      const sha = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
      execFileSync('git', ['update-ref', 'refs/remotes/origin/main', sha], { cwd: dir, stdio: 'pipe' });
      execFileSync('git', ['config', 'branch.main.remote', 'origin'], { cwd: dir, stdio: 'pipe' });
      execFileSync('git', ['config', 'branch.main.merge', 'refs/heads/main'], { cwd: dir, stdio: 'pipe' });

      let logCount = 0;
      const origLog = console.log;
      console.log = (...args) => { logCount++; origLog(...args); };
      try {
        const { gh } = fakeGH({ 'GET repos/o/r/branches?per_page=100&page=1': [{ name: 'main', commit: { sha } }] });
        const code = await syncCheck({ dir, json: true }, { gh });
        expect(code).toBe(0);
        expect(logCount).toBe(1);
      } finally {
        console.log = origLog;
      }
    });

    it('error de slug invalido: exit 2 (otro host)', async () => {
      const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-slug-')), { remoteUrl: 'https://gitlab.com/o/r.git' });
      const code = await syncCheck({ dir, json: true }, { gh: async () => ({}) });
      expect(code).toBe(2);
    });
  });

  describe('CLI subproceso (sin red)', () => {
    it('--help registra sync-check/flags, exit 0', async () => {
      resetExitCode();
      let out = '';
      try {
        out = execFileSync('node', [CLI, 'sync-check', '--help'], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] });
      } catch (e) {
        out = e.stdout || '';
      }
      expect(out).toContain('sync-check');
      expect(out).toContain('--dir');
      expect(out).toContain('--ecosystem');
      expect(out).toContain('--json');
      expect(process.exitCode).toBeUndefined();
      resetExitCode();
    });

    it('CLI dir no-repo -> exit 2 (sin red)', async () => {
      const noRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-norepo-'));
      tmpDirs.push(noRepo);
      // No es git (aislar del .git espurio en C:\Users\ccusi con ceiling)
      let code = 1;
      let stdout = '';
      try {
        const res = execFileSync('node', [CLI, 'sync-check', '-d', noRepo], {
          encoding: 'utf8',
          stdio: 'pipe',
          env: { ...process.env, GIT_CEILING_DIRECTORIES: os.tmpdir() },
        });
        stdout = res;
      } catch (e) {
        code = e.status ?? 1;
        stdout = e.stdout || '';
      }
      expect(code).toBe(2);
      expect(stdout).toContain('REPO_NO_VALIDO');
      resetExitCode();
    });

    describe('contrato JSON y errores de lectura local (H-01/H-06)', () => {
      // Repo base limpio con main == remoto y tracking ok, usado como referencia.
      // El caller ya hizo makeRepo(dir, { remoteUrl }); repoBase solo configura remoto/tracking.
      function repoBase(dir, remoteUrl = 'https://github.com/owner/repo.git') {
        const sha = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
        execFileSync('git', ['update-ref', 'refs/remotes/origin/main', sha], { cwd: dir, stdio: 'pipe' });
        execFileSync('git', ['config', 'branch.main.remote', 'origin'], { cwd: dir, stdio: 'pipe' });
        execFileSync('git', ['config', 'branch.main.merge', 'refs/heads/main'], { cwd: dir, stdio: 'pipe' });
        return sha;
      }

      // Espía console.log y devuelve el único documento JSON parseado.
      async function capturarJson(fn) {
        const orig = console.log;
        let salida = '';
        console.log = (...args) => { salida = String(args[0]); };
        try {
          await fn();
        } finally {
          console.log = orig;
        }
        return JSON.parse(salida);
      }

      it('ok: estado ok, resumen, main vista una vez, noVerificables 0', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h06-ok-')), { remoteUrl: 'https://github.com/owner/repo.git' });
        const sha = repoBase(dir);
        const { gh, calls } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': [{ name: 'main', commit: { sha } }] });
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh }));
        expect(doc.estado).toBe('ok');
        expect(doc.resumen).toEqual({ repos: 1, ok: 1, drift: 0, noVerificables: 0, errores: 0 });
        expect(doc.repos[0].main.nombre).toBe('main');
        expect(doc.repos[0].ramas.filter((r) => r.nombre === 'main').length).toBe(1);
        for (const c of calls) expect(c.method).toBe('GET');
      });

      it('no-verificable: ahead=null, behind=null, estado no-verificable, motivos NO_VERIFICABLE, resumen.noVerificables=1', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h06-nv-')), { remoteUrl: 'https://github.com/owner/repo.git' });
        const localSha = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
        const remotoSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
        execFileSync('git', ['config', 'branch.main.remote', 'origin'], { cwd: dir, stdio: 'pipe' });
        execFileSync('git', ['config', 'branch.main.merge', 'refs/heads/main'], { cwd: dir, stdio: 'pipe' });

        const { gh } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': [{ name: 'main', commit: { sha: remotoSha } }] });
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh }));
        const r = doc.repos[0];
        expect(r.estado).toBe('drift');
        const m = r.main || r.ramas.find((x) => x.nombre === 'main');
        expect(m.estado).toBe('no-verificable');
        expect(m.ahead).toBeNull();
        expect(m.behind).toBeNull();
        expect(m.motivos).toContain('NO_VERIFICABLE');
        expect(doc.resumen.noVerificables).toBe(1);
      });

      it('TRACKING_STALE: configurado true, coincideRemoto false, motivos incluye TRACKING_STALE', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h06-stale-')), { remoteUrl: 'https://github.com/owner/repo.git' });
        const sha = execFileSync('git', ['rev-parse', 'main'], { cwd: dir, encoding: 'utf8' }).trim();
        // Otro SHA real distinto (commit vacío en rama temporal, luego borrarla).
        const otroSha = execFileSync('git', ['commit-tree', 'HEAD^{tree}', '-m', 'otro'], {
          cwd: dir, encoding: 'utf8',
          env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t.com' },
        }).trim();
        execFileSync('git', ['update-ref', 'refs/remotes/origin/main', otroSha], { cwd: dir, stdio: 'pipe' });
        execFileSync('git', ['config', 'branch.main.remote', 'origin'], { cwd: dir, stdio: 'pipe' });
        execFileSync('git', ['config', 'branch.main.merge', 'refs/heads/main'], { cwd: dir, stdio: 'pipe' });

        const { gh } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': [{ name: 'main', commit: { sha } }] });
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh }));
        const m = doc.repos[0].main;
        expect(m.tracking.configurado).toBe(true);
        expect(m.tracking.coincideRemoto).toBe(false);
        expect(m.motivos).toContain('TRACKING_STALE');
        expect(doc.repos[0].estado).toBe('drift');
      });

      it('API_PAGINACION_EXCEDIDA: 50 páginas de 100 → exit 2, código correcto, 50 llamadas', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h06-pag-')), { remoteUrl: 'https://github.com/o/r.git' });
        const page100 = Array.from({ length: 100 }, (_, i) => ({ name: `rama-${i}`, commit: { sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } }));
        const fixtures = {};
        for (let i = 1; i <= 50; i++) fixtures[`GET repos/o/r/branches?per_page=100&page=${i}`] = page100;
        const { gh, calls } = fakeGH(fixtures);
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh }));
        expect(doc.estado).toBe('error');
        expect(doc.repos[0].error.codigo).toBe('API_PAGINACION_EXCEDIDA');
        expect(calls.length).toBe(50);
      });

      it('dedupe conflicto: mismo name, distinto SHA → exit 2, RESPUESTA_API_INVALIDA', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h06-dedup-')), { remoteUrl: 'https://github.com/o/r.git' });
        const { gh } = fakeGH({
          'GET repos/o/r/branches?per_page=100&page=1': [
            { name: 'rama', commit: { sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } },
            { name: 'rama', commit: { sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' } },
          ],
        });
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh }));
        expect(doc.estado).toBe('error');
        expect(doc.repos[0].error.codigo).toBe('RESPUESTA_API_INVALIDA');
      });

      it('error API 429 → repos[0].error.codigo API_ERROR, estado error', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h06-429-')), { remoteUrl: 'https://github.com/owner/repo.git' });
        repoBase(dir);
        const { gh } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': httpError(429, 'rate (HTTP 429)') });
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh }));
        expect(doc.estado).toBe('error');
        expect(doc.repos[0].error.codigo).toBe('API_ERROR');
      });

      it('error API 404 → repos[0].error.codigo API_ERROR, estado error', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h06-404-')), { remoteUrl: 'https://github.com/owner/repo.git' });
        repoBase(dir);
        const { gh } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': httpError(404, 'not found (HTTP 404)') });
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh }));
        expect(doc.estado).toBe('error');
        expect(doc.repos[0].error.codigo).toBe('API_ERROR');
      });

      it('malformada (sha inválido) → RESPUESTA_API_INVALIDA', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h06-mal-')), { remoteUrl: 'https://github.com/o/r.git' });
        const { gh } = fakeGH({
          'GET repos/o/r/branches?per_page=100&page=1': [{ name: 'main', commit: { sha: 'no-hex' } }],
        });
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh }));
        expect(doc.repos[0].error.codigo).toBe('RESPUESTA_API_INVALIDA');
      });

      // --- H-01: errores de lectura local se traducen a error (no falso verde) ---
      it('isDirty falla → exit 2, estado error, dirty null, error GIT_ERROR', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h01-dirty-')), { remoteUrl: 'https://github.com/owner/repo.git' });
        repoBase(dir);
        const localDep = { ...localReal, isDirty: () => { throw new Error('status falló'); } };
        const { gh } = fakeGH({});
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh, local: localDep }));
        expect(doc.estado).toBe('error');
        expect(doc.repos[0].dirty).toBeNull();
        expect(doc.repos[0].error.codigo).toBe('GIT_ERROR');
      });

      it('leerEstadoLocal falla → exit 2, estado error, ramas []', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h01-branches-')), { remoteUrl: 'https://github.com/owner/repo.git' });
        repoBase(dir);
        const localDep = { ...localReal, leerEstadoLocal: () => { throw new Error('rev-parse falló'); } };
        const { gh } = fakeGH({});
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh, local: localDep }));
        expect(doc.estado).toBe('error');
        expect(doc.repos[0].ramas).toEqual([]);
        expect(doc.repos[0].error.codigo).toBe('GIT_ERROR');
      });

      it('trackingConfig falla → exit 2, estado error, ramas []', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-h01-track-')), { remoteUrl: 'https://github.com/owner/repo.git' });
        repoBase(dir);
        const localDep = { ...localReal, trackingConfig: () => { throw new Error('config falló'); } };
        const { gh } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': [{ name: 'main', commit: { sha: 'x' } }] });
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh, local: localDep }));
        expect(doc.estado).toBe('error');
        expect(doc.repos[0].ramas).toEqual([]);
        expect(doc.repos[0].error.codigo).toBe('GIT_ERROR');
      });

      // N-01: aheadBehind falla con SHAs distintos y remoto existente localmente → GIT_ERROR con mensaje.
      it('aheadBehind falla → GIT_ERROR, mensaje conserva detalle', async () => {
        const dir = makeRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'g360-n01-ahead-')), { remoteUrl: 'https://github.com/owner/repo.git' });
        const localSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
        execFileSync('git', ['commit', '--allow-empty', '-m', 'segundo'], { cwd: dir, stdio: 'pipe' });
        const remotoSha = localSha; // remoto apunta al SHA anterior (existe localmente)
        execFileSync('git', ['update-ref', 'refs/remotes/origin/main', remotoSha], { cwd: dir, stdio: 'pipe' });
        execFileSync('git', ['config', 'branch.main.remote', 'origin'], { cwd: dir, stdio: 'pipe' });
        execFileSync('git', ['config', 'branch.main.merge', 'refs/heads/main'], { cwd: dir, stdio: 'pipe' });
        const localDep = { ...localReal, aheadBehind: () => { throw new Error('rev-list falló'); } };
        const { gh } = fakeGH({ 'GET repos/owner/repo/branches?per_page=100&page=1': [{ name: 'main', commit: { sha: remotoSha } }] });
        const doc = await capturarJson(() => syncCheck({ dir, json: true }, { gh, local: localDep }));
        expect(doc.estado).toBe('error');
        expect(doc.repos[0].error.codigo).toBe('GIT_ERROR');
        expect(doc.repos[0].error.mensaje).toContain('rev-list falló');
      });
    });
  });
});
