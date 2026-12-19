/**
 * @file scan.test.js
 * @description Tests honestos del comando scan. No depende de Python: mockea
 * ../lib/python-runner.js conservando g360CorePath real. No mockea fs.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let mockResult = JSON.stringify({
  valid: [],
  invalid: [],
  stats: { total: 0, valid: 0, invalid: 0 },
});

const runPythonStdoutMock = vi.fn(async () => mockResult);

vi.mock('../lib/python-runner.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    runPythonStdout: runPythonStdoutMock,
  };
});

let consoleLogSpy;
let consoleErrorSpy;
let processExitSpy;

function captureConsole() {
  consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
}

function restoreConsole() {
  consoleLogSpy.mockRestore();
  consoleErrorSpy.mockRestore();
}

function captureProcessExit() {
  processExitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit called');
  });
}

function restoreProcessExit() {
  processExitSpy.mockRestore();
}

async function importScan() {
  vi.resetModules();
  return await import('./scan.js');
}

describe('scan command', () => {
  beforeEach(() => {
    mockResult = JSON.stringify({
      valid: [],
      invalid: [],
      stats: { total: 0, valid: 0, invalid: 0 },
    });
    runPythonStdoutMock.mockImplementation(async () => mockResult);
    runPythonStdoutMock.mockClear();
    captureConsole();
    captureProcessExit();
  });

  afterEach(() => {
    restoreConsole();
    restoreProcessExit();
  });

  describe('codigo Python generado', () => {
    it('recursive:true usa sys.path.insert, find_erp_files_in_dir, sys.argv[1] y recursive=True', async () => {
      const { scan } = await importScan();
      await scan('/tmp/dir', { recursive: true });

      const [pyCode, args] = runPythonStdoutMock.mock.calls[0];

      expect(pyCode).toContain('sys.path.insert');
      expect(pyCode).toContain('from g360_core.scanner import find_erp_files_in_dir');
      expect(pyCode).toContain('sys.argv[1]');
      expect(pyCode).toContain('recursive=True');
      expect(pyCode).not.toContain('recursive=false');
      expect(pyCode).not.toContain('recursive=true');
      // El directorio no se interpola en el codigo
      expect(pyCode).not.toContain("Path('/tmp/dir')");
      expect(pyCode).not.toContain("Path(r'/tmp/dir')");
      // Se pasa como segundo argumento
      expect(args).toEqual(['/tmp/dir']);
    });

    it('recursive:false genera recursive=False', async () => {
      const { scan } = await importScan();
      await scan('/tmp/dir', { recursive: false });

      const [pyCode] = runPythonStdoutMock.mock.calls[0];

      expect(pyCode).toContain('recursive=False');
      expect(pyCode).not.toContain('recursive=True');
      expect(pyCode).not.toContain('recursive=true');
      expect(pyCode).not.toContain('recursive=false');
    });

    it('directorio con backslashes no se interpola en el codigo Python', async () => {
      const { scan } = await importScan();
      await scan('C:\\Mi carpeta\\data', { recursive: true });

      const [pyCode, args] = runPythonStdoutMock.mock.calls[0];

      expect(pyCode).not.toContain('C:\\Mi carpeta\\data');
      expect(args).toEqual(['C:\\Mi carpeta\\data']);
    });

    it('g360CorePath real se conserva en el codigo', async () => {
      const { scan } = await importScan();
      await scan('/tmp/dir', { recursive: true });

      const [pyCode] = runPythonStdoutMock.mock.calls[0];

      expect(pyCode).toContain('import sys');
      expect(pyCode).toContain('sys.path.insert(0');
    });
  });

  describe('salida de consola (exito)', () => {
    it('imprime Total/Validos/Invalidos desde stats', async () => {
      mockResult = JSON.stringify({
        valid: [{ path: 'a.erp', erp_type: 'sap', size_bytes: 10 }],
        invalid: [],
        stats: { total: 2, valid: 1, invalid: 1 },
      });
      const { scan } = await importScan();
      await scan('/tmp/dir', { recursive: true });

      const output = consoleLogSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(output).toContain('Total archivos: 2');
      expect(output).toContain('Validos: 1');
      expect(output).toContain('Invalidos: 1');
    });
  });

  describe('camino de error', () => {
    it('llama process.exit(1) y loguea Error escaneando cuando Python falla', async () => {
      const err = new Error('python exploto');
      runPythonStdoutMock.mockRejectedValue(err);
      const { scan } = await importScan();

      await expect(scan('/tmp/dir', { recursive: true })).rejects.toThrow('process.exit called');

      expect(processExitSpy).toHaveBeenCalledWith(1);
      const errorOutput = consoleErrorSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(errorOutput).toContain('Error escaneando');
    });
  });
});
