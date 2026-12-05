import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import path from 'path';
const fs = require('fs');
const os = require('os');

const CLI = path.resolve(__dirname, '..', 'src', 'cli.js');

describe('CLI integration - evaluator command', () => {
  it('registra el comando evaluator en --help', () => {
    const out = execFileSync('node', [CLI, '--help'], { encoding: 'utf8' });
    expect(out).toContain('evaluator');
  });

  it('evaluator --help responde sin crash', () => {
    const out = execFileSync('node', [CLI, 'evaluator', '--help'], { encoding: 'utf8' });
    expect(out).toContain('Eval');
  });

  it('evaluator con entrada inexistente termina sin matar el worker', () => {
    let threw = false;
    let exitCode = 0;
    let stderr = '';
    try {
      execFileSync('node', [CLI, 'evaluator', '--proposals', './nonexistent-file-xyz.json'], {
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch (err) {
      threw = true;
      exitCode = err.status;
      stderr = err.stderr || '';
    }
    expect(threw).toBe(true);
    expect(exitCode).not.toBe(0);
    expect(stderr).not.toMatch(/unhandled|crash|segmentation/i);
  });
});

describe('CLI integration - A evaluator --use-model-resolver', () => {
  it('evaluator --use-model-resolver --dry-run with proposals activates resolver', () => {
    const fs = require('fs');
    const proposals = [{ role: 'architect', model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none', confidence: 0.9 }];
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'h3-int-'));
    const proposalsPath = path.join(tmpDir, 'test-h3-int.json');
    fs.writeFileSync(proposalsPath, JSON.stringify(proposals));
    try {
      const out = execFileSync('node', [CLI, 'evaluator', '--proposals', proposalsPath, '--use-model-resolver', '--dry-run'], { encoding: 'utf8' });
      expect(out).toContain('model resolver active');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('evaluator --dry-run without flag uses default config', () => {
    const fs = require('fs');
    const proposals = [{ role: 'architect', model: 'nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b#none', confidence: 0.9 }];
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'h3-int-'));
    const proposalsPath = path.join(tmpDir, 'test-h3-default-int.json');
    fs.writeFileSync(proposalsPath, JSON.stringify(proposals));
    try {
      const out = execFileSync('node', [CLI, 'evaluator', '--proposals', proposalsPath, '--dry-run'], { encoding: 'utf8' });
      expect(out).toContain('Using default');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('CLI integration - H4 addon', () => {
  it('addon list does not crash', () => {
    const out = execFileSync('node', [CLI, 'addon', 'list'], { encoding: 'utf8' });
    expect(out).toContain('Addon Manager');
  });

  it('addon install test-pkg receives pkg', () => {
    const out = execFileSync('node', [CLI, 'addon', 'install', 'test-pkg'], { encoding: 'utf8' });
    expect(out).toContain('Addon Manager');
  });
});

describe('CLI integration - H5 lint', () => {
  it('lint naming produces different output than lint all', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-'));
    fs.writeFileSync(path.join(tmpDir, 'test.js'), 'const result = 1;\nlet Data = 2;\n', 'utf8');
    try {
      const outNaming = execFileSync('node', [CLI, 'lint', 'naming', '--project', tmpDir], { encoding: 'utf8' });
      const outAll = execFileSync('node', [CLI, 'lint', 'all', '--project', tmpDir], { encoding: 'utf8' });
      expect(outNaming).not.toBe(outAll);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('lint without args defaults to all', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-default-'));
    try {
      const out = execFileSync('node', [CLI, 'lint', '--project', tmpDir], { encoding: 'utf8' });
      expect(out).toContain('No se encontró README.md');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('CLI integration - H8 verbose', () => {
  it('init --verbose shows skill colors', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'init-verbose-'));
    try {
      const out = execFileSync('node', [CLI, 'init', 'test-h8', '--verbose'], { encoding: 'utf8', input: 'n\n', cwd: tmpDir });
      expect(out).toContain('Project');
      expect(out).toContain('Colores:');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
