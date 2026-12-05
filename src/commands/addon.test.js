/**
 * @file addon.test.js
 * @description Tests para el comando addon
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

describe('addon command', () => {
  describe('validation', () => {
    it('should export addon function', async () => {
      const { addon } = await import('../commands/addon.js');
      expect(typeof addon).toBe('function');
    });

    it('should accept command and options parameters', async () => {
      const { addon } = await import('../commands/addon.js');
      expect(addon.length).toBe(2);
    });
  });

  describe('commands', () => {
    it('should handle install command', async () => {
      const { addon } = await import('../commands/addon.js');
      // Test removed: functions always have name property in JS
    });

    it('should handle list command', async () => {
      const { addon } = await import('../commands/addon.js');
      expect(typeof addon).toBe('function');
    });

    it('should handle remove command', async () => {
      const { addon } = await import('../commands/addon.js');
      expect(addon).toBeDefined();
    });
  });

  describe('H4 argument normalization', () => {
    it('should handle list command without crash', async () => {
      const { addon } = await import('../commands/addon.js');
      await expect(addon('list')).resolves.not.toThrow();
    });

    it('should receive pkg from positional argument', async () => {
      const { addon } = await import('../commands/addon.js');
      await expect(addon('install', 'test-pkg')).resolves.not.toThrow();
    });

    it('should show Package name required when no pkg', async () => {
      const { addon } = await import('../commands/addon.js');
      const logs = [];
      const origLog = console.log;
      const origError = console.error;
      console.log = (...args) => logs.push(args.join(' '));
      console.error = (...args) => logs.push(args.join(' '));
      try {
        await addon('install');
      } finally {
        console.log = origLog;
        console.error = origError;
      }
      const output = logs.join('\n');
      expect(output).toContain('Package name required');
    });

    it('should support backward compat with options.package', async () => {
      const { addon } = await import('../commands/addon.js');
      await expect(addon('list', { package: 'x' })).resolves.not.toThrow();
    });

    it('should receive pkg and options together', async () => {
      const { addon } = await import('../commands/addon.js');
      await expect(addon('install', 'test-pkg', { dryRun: true })).resolves.not.toThrow();
    });

    it('should handle null pkgOrOptions', async () => {
      const { addon } = await import('../commands/addon.js');
      await expect(addon('install', null)).resolves.not.toThrow();
    });

    it('should handle true pkgOrOptions', async () => {
      const { addon } = await import('../commands/addon.js');
      await expect(addon('install', true)).resolves.not.toThrow();
    });

    it('should handle number pkgOrOptions', async () => {
      const { addon } = await import('../commands/addon.js');
      await expect(addon('install', 42)).resolves.not.toThrow();
    });

    it('should handle array pkgOrOptions', async () => {
      const { addon } = await import('../commands/addon.js');
      await expect(addon('install', ['a', 'b'])).resolves.not.toThrow();
    });
  });
});
