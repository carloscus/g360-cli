import { describe, it, expect } from 'vitest';
import { execFileSync } from 'child_process';
import path from 'path';

const CLI = path.resolve(__dirname, '..', 'src', 'cli.js');

function run(args, opts = {}) {
  return execFileSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 30000,
    ...opts,
  });
}

describe('CLI smoke - versioned commands', () => {
  it('--help sale 0 y contiene ui', () => {
    const out = run(['--help']);
    expect(out).toContain('ui');
  });

  it('ui --help sale 0 y lista check, init, update', () => {
    const out = run(['ui', '--help']);
    expect(out).toContain('check');
    expect(out).toContain('init');
    expect(out).toContain('update');
  });

  it('tokens --help contiene --check', () => {
    const out = run(['tokens', '--help']);
    expect(out).toContain('--check');
  });

  it('lint --help contiene --strict o design', () => {
    const out = run(['lint', '--help']);
    expect(out).toMatch(/--strict|design/);
  });
});
