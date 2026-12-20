import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const ROOT = path.resolve(__dirname, '..');
const SCRIPT_PATH = path.join(ROOT, 'scripts/check-agents.mjs');

describe('scripts/check-agents', () => {
  let tmp;
  let agentsDir;
  let jsonPath;
  let originalEnv;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'check-agents-test-'));
    agentsDir = path.join(tmp, 'agents');
    jsonPath = path.join(tmp, 'opencode.json');
    await fs.ensureDir(agentsDir);
    originalEnv = { ...process.env };
    process.env.OPENCODE_DIR = tmp;
  });

  afterEach(async () => {
    process.env = originalEnv;
    await fs.remove(tmp);
  });

  function writeMd(name, frontmatter) {
    const fm = frontmatter ? `---\n${frontmatter}\n---\n\nbody ${name}` : `body ${name}`;
    return fs.writeFile(path.join(agentsDir, `${name}.md`), fm, 'utf8');
  }

  function writeJson(agents) {
    return fs.writeJson(jsonPath, { agents }, { spaces: 2 });
  }

  function runCheck(args = []) {
    return execFileSync(process.execPath, [SCRIPT_PATH, ...args], {
      env: { ...process.env, OPENCODE_DIR: tmp },
      encoding: 'utf8',
    });
  }

  function runCheckWithCode(args = []) {
    try {
      const out = runCheck(args);
      return { code: 0, out };
    } catch (err) {
      return { code: err.status || 1, out: (err.stdout || '') + (err.stderr || '') };
    }
  }

  it('OK: md con frontmatter igual a opencode.json -> exit 0 y "OK <name>"', async () => {
    await writeMd('architect', "description: 'Arquitecto implementador'\nmode: subagent\nmodel: 'nvidia/nemotron'\nsteps: 40");
    await writeJson({ architect: { description: 'Arquitecto implementador', mode: 'subagent', model: 'nvidia/nemotron', steps: 40 } });

    const { code, out } = runCheckWithCode();
    expect(code).toBe(0);
    expect(out).toContain('OK architect');
  });

  it('steps comparado como numero (md 10 vs json 10) -> OK, no drift', async () => {
    await writeMd('guardian', "description: 'Guardian'\nmode: subagent\nmodel: 'opencode-go/minimax'\nsteps: 10");
    await writeJson({ guardian: { description: 'Guardian', mode: 'subagent', model: 'opencode-go/minimax', steps: 10 } });

    const { code, out } = runCheckWithCode();
    expect(code).toBe(0);
    expect(out).toContain('OK guardian');
  });

  it('DRIFT: json con model/description distintos -> exit 1 y "DRIFT <name> <field>"', async () => {
    await writeMd('reviewer', "description: 'Revisor'\nmode: subagent\nmodel: 'opencode-go/glm'\nsteps: 15");
    await writeJson({ reviewer: { description: 'Otro', mode: 'subagent', model: 'otro/model', steps: 15 } });

    const { code, out } = runCheckWithCode();
    expect(code).toBe(1);
    expect(out).toMatch(/DRIFT reviewer description/);
    expect(out).toMatch(/DRIFT reviewer model/);
  });

  it('SIN_JSON: md sin entrada json -> exit 1 y "SIN_JSON <name>"', async () => {
    await writeMd('proposer', "description: 'Proposer'\nmode: subagent\nmodel: 'x'\nsteps: 40");
    await writeJson({});

    const { code, out } = runCheckWithCode();
    expect(code).toBe(1);
    expect(out).toContain('SIN_JSON proposer');
  });

  it('SIN_MD: entrada json sin md -> exit 0 y "SIN_MD <name>" (advertencia)', async () => {
    await writeJson({ evaluator: { description: 'E', mode: 'subagent', model: 'x', steps: 40 } });

    const { code, out } = runCheckWithCode();
    expect(code).toBe(0);
    expect(out).toContain('SIN_MD evaluator');
  });

  it('--fix: con drift, exit 0 y json actualizado desde md (description/mode/model/steps) y permissions intacto', async () => {
    const mdFields = { description: 'Arquitecto actualizado', mode: 'subagent', model: 'nuevo/model', steps: 25 };
    await writeMd('architect', `description: '${mdFields.description}'\nmode: ${mdFields.mode}\nmodel: '${mdFields.model}'\nsteps: ${mdFields.steps}`);
    const jsonAgent = {
      description: 'Viejo',
      mode: 'primary',
      model: 'viejo/model',
      steps: 5,
      permissions: [{ action: 'edit', resource: '*', effect: 'allow' }],
    };
    await writeJson({ architect: jsonAgent });

    const { code, out } = runCheckWithCode(['--fix']);
    expect(code).toBe(0);
    // En --fix el script reporta los DRIFT que corrigio (no imprime OK); lo
    // importante es que salga limpio y haya persistido los cambios.
    const escrito = await fs.readJson(jsonPath);
    const actualizado = escrito.agents.architect;
    expect(actualizado.description).toBe(mdFields.description);
    expect(actualizado.mode).toBe(mdFields.mode);
    expect(actualizado.model).toBe(mdFields.model);
    expect(actualizado.steps).toBe(mdFields.steps);
    // permissions (campo extra) intacto
    expect(actualizado.permissions).toEqual([{ action: 'edit', resource: '*', effect: 'allow' }]);
  });

  it('--fix: SIN_JSON (md sin entrada en json) -> exit 1 (no reparable)', async () => {
    await writeMd('proposer', "description: 'Proposer'\nmode: subagent\nmodel: 'x'\nsteps: 40");
    await writeJson({});

    const { code } = runCheckWithCode(['--fix']);
    expect(code).toBe(1);
  });

  it('opencode.json ausente -> exit 2 y salida con "ERROR:"', async () => {
    // no se escribe opencode.json
    await writeMd('architect', "description: 'Arquitecto'\nmode: subagent\nmodel: 'x'\nsteps: 40");

    const { code, out } = runCheckWithCode();
    expect(code).toBe(2);
    expect(out).toContain('ERROR:');
  });
});
