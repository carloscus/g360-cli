import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../lib/flet-capture.js', () => ({
  captureFletApp: vi.fn().mockResolvedValue({ ok: true, output: 'out.png', stderr: '' }),
  detectFletEntry: vi.fn().mockReturnValue('/proj/main.py'),
}));

import { capture } from './capture.js';
import { captureFletApp } from '../lib/flet-capture.js';

const mockedCaptureFletApp = vi.mocked(captureFletApp);

describe('capture command', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('pasa state/theme/viewport/ready-timeout al wrapper', async () => {
    await capture({
      project: '.',
      wait: 3,
      timeout: 45,
      out: 'assets/screenshots/x.png',
      state: 'loading',
      theme: 'dark',
      viewport: 'desktop 1440x900',
      'ready-timeout': 10,
    });

    const opts = mockedCaptureFletApp.mock.calls[0][0];
    expect(opts.uiState).toBe('loading');
    expect(opts.theme).toBe('dark');
    expect(opts.viewport).toBe('desktop 1440x900');
    expect(opts.readyTimeout).toBe(10);
  });

  it('no rompe el uso actual sin las nuevas opciones', async () => {
    await capture({ project: '.', wait: 3, timeout: 45 });

    const opts = mockedCaptureFletApp.mock.calls[0][0];
    expect(opts.uiState).toBeUndefined();
    expect(opts.readyTimeout).toBeUndefined();
    expect(opts.entry).toBe('/proj/main.py');
  });
});
