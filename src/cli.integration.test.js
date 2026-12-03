import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import path from 'path';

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
