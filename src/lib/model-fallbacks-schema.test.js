import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import Ajv from 'ajv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..', '..');
const SCHEMA_PATH = path.join(ROOT, 'src/schemas/model-fallbacks-schema.json');

const schema = fs.readJsonSync(SCHEMA_PATH);
let compileSchema;

beforeAll(() => {
  const ajv = new Ajv({ allErrors: true });
  compileSchema = ajv.compile(schema);
});

const baseValido = {
  version: 2,
  roles: {
    evaluator: {
      primary: 'opencode/qwen3.8-flash#xhigh',
      fallbacks: ['opencode/glm-5.3-flash#xhigh'],
      costo: 'alto',
      proveedor_verificado: 'opencode'
    }
  }
};

describe('model-fallbacks-schema', () => {
  it('acepta el JSON v2 válido del repo (10 roles, 50 IDs)', () => {
    const fallbacks = fs.readJsonSync(
      path.join(ROOT, 'src/assets/config/model-fallbacks.json')
    );
    expect(compileSchema(fallbacks)).toBe(true);
    expect(Object.keys(fallbacks.roles).length).toBe(10);
    expect(fallbacks.roles.guardian).toBeDefined();
    expect(fallbacks.roles.guardian.primary).toBe('opencode-go/minimax-m3.1-flash#high');
    expect(fallbacks.roles.guardian.fallbacks).toEqual([
      'agnes/agnes-2.5-flash',
      'opencode/glm-5.3-flash#none',
      'nvidia/minimaxai/minimax-m3.1-flash#high',
      'openrouter/minimax/minimax-m3.1-flash#high',
    ]);
  });

  it('rechaza version distinta de 2 (AD-5 / V-5)', () => {
    const data = { ...baseValido, version: 3 };
    expect(compileSchema(data)).toBe(false);
  });

  it('rechaza version ausente', () => {
    const { version, ...sinVersion } = baseValido;
    expect(compileSchema(sinVersion)).toBe(false);
  });

  it('rechaza roles vacio (minProperties 1)', () => {
    const data = { ...baseValido, roles: {} };
    expect(compileSchema(data)).toBe(false);
  });

  it('rechaza rol con clave que tiene whitespace', () => {
    const data = {
      version: 2,
      roles: { 'rol con espacio': { primary: 'm#x', fallbacks: [] } }
    };
    expect(compileSchema(data)).toBe(false);
  });

  it('rechaza primary con whitespace (P2: sin whitespace, no exige /)', () => {
    const data = {
      version: 2,
      roles: { r: { primary: 'm con espacio', fallbacks: [] } }
    };
    expect(compileSchema(data)).toBe(false);
  });

  it('rechaza fallback con whitespace', () => {
    const data = {
      version: 2,
      roles: { r: { primary: 'm#x', fallbacks: ['fb con espacio'] } }
    };
    expect(compileSchema(data)).toBe(false);
  });

  it('acepta ID sin "/" (P2: no exigir slash)', () => {
    const data = {
      version: 2,
      roles: { r: { primary: 'modelo-sin-slash#xhigh', fallbacks: [] } }
    };
    expect(compileSchema(data)).toBe(true);
  });

  it('rechaza primary faltante', () => {
    const data = {
      version: 2,
      roles: { r: { fallbacks: ['m#x'] } }
    };
    expect(compileSchema(data)).toBe(false);
  });

  it('rechaza fallbacks faltante', () => {
    const data = {
      version: 2,
      roles: { r: { primary: 'm#x' } }
    };
    expect(compileSchema(data)).toBe(false);
  });

  it('acepta costo y proveedor_verificado opcionales (F-2)', () => {
    const data = {
      version: 2,
      roles: { r: { primary: 'm#x', fallbacks: [], costo: 'alto', proveedor_verificado: 'opencode' } }
    };
    expect(compileSchema(data)).toBe(true);
  });

  it('acepta rol sin costo ni proveedor_verificado (F-2 opcionales)', () => {
    const data = { version: 2, roles: { r: { primary: 'm#x', fallbacks: [] } } };
    expect(compileSchema(data)).toBe(true);
  });

  it('rechaza propiedad adicional en raiz (AD-4 additionalProperties false)', () => {
    const data = { ...baseValido, extra: true };
    expect(compileSchema(data)).toBe(false);
  });

  it('rechaza propiedad adicional en rol (AD-4)', () => {
    const data = {
      version: 2,
      roles: { r: { primary: 'm#x', fallbacks: [], campoExtra: 'x' } }
    };
    expect(compileSchema(data)).toBe(false);
  });
});
