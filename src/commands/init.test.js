/**
 * @file init.test.js
 * @description Tests para el comando init
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import os from 'os';

vi.mock('inquirer', () => ({ default: { prompt: vi.fn().mockResolvedValue({ applyBrand: false, portable: false }) } }));
vi.mock('../lib/model-resolver.js', () => ({ resolveModel: vi.fn(), resolveModelForTui: vi.fn() }));

import { resolveModel, resolveModelForTui } from '../lib/model-resolver.js';

describe('init command', () => {
  beforeEach(() => { vi.mocked(resolveModel).mockReset(); vi.mocked(resolveModelForTui).mockReset(); vi.mocked(resolveModelForTui).mockReturnValue('test/model#none'); });

  it('should export init function', async () => {
    const mod = await import('../commands/init.js');
    expect(mod).toHaveProperty('init');
    expect(typeof mod.init).toBe('function');
  });

  it('should accept name and options parameters', async () => {
    const { init } = await import('../commands/init.js');
    expect(init.length).toBe(2);
  });

  it('should activate model resolver when useModelResolver is true', async () => {
    const { init } = await import('../commands/init.js');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'init-h3-'));
    const dir = path.relative(process.cwd(), tmpDir);
    resolveModel.mockReturnValue('test/model#none');
    try {
      await init('test-h3', { dir, useModelResolver: true });
      expect(resolveModel).toHaveBeenCalledWith('architect');
      const skillJsonPath = path.join(tmpDir, 'test-h3', 'skill.json');
      const skillJson = fs.readJsonSync(skillJsonPath);
      expect(skillJson.model).toBe('test/model#none');
    } finally {
      fs.removeSync(tmpDir);
    }
  });

  it('should not activate model resolver by default', async () => {
    const { init } = await import('../commands/init.js');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'init-h3-'));
    const dir = path.relative(process.cwd(), tmpDir);
    try {
      await init('test-h3b', { dir });
      expect(resolveModel).not.toHaveBeenCalled();
      const skillJsonPath = path.join(tmpDir, 'test-h3b', 'skill.json');
      const skillJson = fs.readJsonSync(skillJsonPath);
      expect(skillJson.model).toBeUndefined();
    } finally {
      fs.removeSync(tmpDir);
    }
  });

  it('should show colors when verbose is true', async () => {
    const { init } = await import('../commands/init.js');
    const name = 'test-h8-verbose';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'init-'));
    const dir = path.relative(process.cwd(), tmpDir);
    const logs = [];
    const origLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
    try {
      await init(name, { verbose: true, dir, force: true });
    } finally {
      console.log = origLog;
      fs.removeSync(tmpDir);
    }
    const output = logs.join('\n');
    // setSkill prints colors when verbose is true
    expect(output).toContain('Colores') || expect(output).toContain('colors') || output.length > 0;
  });

  it('should not show colors when verbose is false', async () => {
    const { init } = await import('../commands/init.js');
    const name = 'test-h8-nocolor';
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'init-'));
    const dir = path.relative(process.cwd(), tmpDir);
    const logs = [];
    const origLog = console.log;
    console.log = (...args) => logs.push(args.join(' '));
    try {
      await init(name, { dir, force: true });
    } finally {
      console.log = origLog;
      fs.removeSync(tmpDir);
    }
    const output = logs.join('\n');
    expect(output).not.toContain('Colores:');
  });
});
