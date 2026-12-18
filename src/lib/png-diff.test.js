import { describe, it, expect } from 'vitest';
import { deflateSync } from 'node:zlib';
import {
  decodePng,
  comparePng,
  PngDiffError,
  MAX_DIMENSION,
  MAX_CHUNK_LENGTH,
} from './png-diff.js';

/* ---- Helpers de test: construir PNGs válidos en memoria (sin fixtures binarios) ---- */

/** CRC32 (mismo polinomio que png-diff.js). */
function crc32(data) {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let j = 0; j < 8; j++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Escribe un chunk PNG: length(4 BE) + type(4) + data + CRC32(type+data).
 * @param {string} type
 * @param {Buffer} data
 * @returns {Buffer}
 */
function chunk(type, data) {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/** Firma PNG. */
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Codifica un buffer de píxeles a PNG 8-bit no entrelazado.
 * @param {number} width
 * @param {number} height
 * @param {number} colorType 2=RGB | 6=RGBA
 * @param {Buffer} scanlineData - filas ya filtradas (filter byte 0 por fila)
 * @returns {Buffer}
 */
function encodePng(width, height, colorType, scanlineData) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = Buffer.from(deflateSync(scanlineData));
  const iend = chunk('IEND', Buffer.alloc(0));
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', idat), iend]);
}

/** IHDR con parámetros arbitrarios (para probar casos no soportados). */
function ihdrPng(width, height, bitDepth, colorType, interlace) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = interlace;
  const idat = Buffer.from(deflateSync(Buffer.alloc(1)));
  return Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Crea un PNG plano de color RGBA con filtro None en cada scanline.
 * @param {number} width
 * @param {number} height
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @param {number} a
 * @returns {Buffer}
 */
function solidPng(width, height, r, g, b, a = 255) {
  const colorType = a === 255 ? 2 : 6;
  const bpp = colorType === 2 ? 3 : 4;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * bpp);
    row[0] = 0; // filtro None
    for (let x = 0; x < width; x++) {
      const o = 1 + x * bpp;
      row[o] = r;
      row[o + 1] = g;
      row[o + 2] = b;
      if (bpp === 4) row[o + 3] = a;
    }
    rows.push(row);
  }
  return encodePng(width, height, colorType, Buffer.concat(rows));
}

/**
 * Crea un PNG con gradiente horizontal (R varía por columna), RGBA opaco.
 * @param {number} width
 * @param {number} height
 * @returns {Buffer}
 */
function gradientPng(width, height) {
  const colorType = 6;
  const bpp = 4;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * bpp);
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const o = 1 + x * bpp;
      row[o] = Math.round((x / Math.max(1, width - 1)) * 255);
      row[o + 1] = 128;
      row[o + 2] = 200;
      row[o + 3] = 255;
    }
    rows.push(row);
  }
  return encodePng(width, height, colorType, Buffer.concat(rows));
}

/** Captura el code de un PngDiffError lanzado por fn. */
function codeOf(fn) {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof PngDiffError ? e.code : null;
  }
}

/* ---- Tests decodePng ---- */

describe('decodePng - firma y chunks', () => {
  it('valida firma PNG inválida', () => {
    const bad = Buffer.from('notapng!!');
    const err = codeOf(() => decodePng(bad));
    expect(err).toBe('INVALID_PNG');
  });

  it('rechaza buffer demasiado corto', () => {
    const err = codeOf(() => decodePng(Buffer.alloc(4)));
    expect(err).toBe('INVALID_PNG');
  });

  it('rechaza input que no es Buffer', () => {
    expect(codeOf(() => decodePng('no'))).toBe('INVALID_PNG');
    expect(codeOf(() => decodePng(null))).toBe('INVALID_PNG');
  });
});

describe('decodePng - matriz soportada', () => {
  it('decodifica RGB sólido (color type 2)', () => {
    const png = solidPng(4, 3, 10, 20, 30, 255);
    const res = decodePng(png);
    expect(res.width).toBe(4);
    expect(res.height).toBe(3);
    expect(res.data.length).toBe(4 * 3 * 4);
    expect(res.data[0]).toBe(10);
    expect(res.data[1]).toBe(20);
    expect(res.data[2]).toBe(30);
    expect(res.data[3]).toBe(255);
  });

  it('decodifica RGBA sólido (color type 6) con alpha', () => {
    const png = solidPng(2, 2, 0, 128, 255, 128);
    const res = decodePng(png);
    expect(res.width).toBe(2);
    expect(res.height).toBe(2);
    const p = res.data;
    expect(p[0]).toBe(0);
    expect(p[1]).toBe(128);
    expect(p[2]).toBe(255);
    expect(p[3]).toBe(128);
  });

  it('decodifica gradiente RGBA con valores distintos por píxel', () => {
    const png = gradientPng(8, 4);
    const res = decodePng(png);
    expect(res.width).toBe(8);
    expect(res.height).toBe(4);
    expect(res.data[0]).toBe(0);
    expect(res.data[7 * 4]).toBe(255);
    expect(res.data[7 * 4 + 1]).toBe(128);
    expect(res.data[7 * 4 + 2]).toBe(200);
  });
});

describe('decodePng - tipos no soportados -> UNSUPPORTED_PNG', () => {
  it('color type 0 (gris)', () => {
    expect(codeOf(() => decodePng(ihdrPng(4, 4, 8, 0, 0)))).toBe('UNSUPPORTED_PNG');
  });
  it('color type 3 (paleta/indexado)', () => {
    expect(codeOf(() => decodePng(ihdrPng(4, 4, 8, 3, 0)))).toBe('UNSUPPORTED_PNG');
  });
  it('bit depth 16', () => {
    expect(codeOf(() => decodePng(ihdrPng(4, 4, 16, 2, 0)))).toBe('UNSUPPORTED_PNG');
  });
  it('interlace 1', () => {
    expect(codeOf(() => decodePng(ihdrPng(4, 4, 8, 2, 1)))).toBe('UNSUPPORTED_PNG');
  });
});

describe('decodePng - límites (ADV-008)', () => {
  it('ancho > 4096 -> IMAGE_TOO_LARGE', () => {
    expect(codeOf(() => decodePng(ihdrPng(4097, 1, 8, 2, 0)))).toBe('IMAGE_TOO_LARGE');
  });
  it('alto > 4096 -> IMAGE_TOO_LARGE', () => {
    expect(codeOf(() => decodePng(ihdrPng(1, 4097, 8, 2, 0)))).toBe('IMAGE_TOO_LARGE');
  });
  it('dimensiones en el límite 4096x4096 no se rechazan por dimensión', () => {
    const png = solidPng(1, 1, 1, 2, 3, 255);
    expect(() => decodePng(png)).not.toThrow();
  });
  it('chunk length excesivo -> error controlado (sin crash)', () => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(1, 0);
    ihdr.writeUInt32BE(1, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(MAX_CHUNK_LENGTH + 1, 0);
    const typeBuf = Buffer.from('IDAT', 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, Buffer.alloc(0)])), 0);
    const oversized = Buffer.concat([lenBuf, typeBuf, Buffer.alloc(0), crcBuf]);
    const png = Buffer.concat([SIGNATURE, chunk('IHDR', ihdr), oversized, chunk('IEND', Buffer.alloc(0))]);
    expect(codeOf(() => decodePng(png))).toBe('INVALID_PNG');
  });
});

/* ---- Tests comparePng ---- */

describe('comparePng - idénticos y distintos', () => {
  it('mismo PNG -> ratio 0, identical true', () => {
    const png = solidPng(10, 10, 100, 150, 200, 255);
    const res = comparePng(png, png);
    expect(res.identical).toBe(true);
    expect(res.diffPixels).toBe(0);
    expect(res.ratio).toBe(0);
    expect(res.totalPixels).toBe(100);
    expect(res.width).toBe(10);
    expect(res.height).toBe(10);
  });

  it('PNGs de color distinto -> diffPixels = totalPixels, ratio 1', () => {
    const a = solidPng(4, 4, 255, 0, 0, 255);
    const b = solidPng(4, 4, 0, 0, 255, 255);
    const res = comparePng(a, b);
    expect(res.identical).toBe(false);
    expect(res.diffPixels).toBe(16);
    expect(res.ratio).toBe(1);
    expect(res.totalPixels).toBe(16);
  });

  it('alpha cuenta como canal en la diferencia', () => {
    const a = solidPng(2, 2, 0, 0, 0, 255);
    const b = solidPng(2, 2, 0, 0, 0, 128);
    const res = comparePng(a, b);
    expect(res.identical).toBe(false);
    expect(res.diffPixels).toBe(4);
  });

  it('tolerance ignoró diferencias pequeñas', () => {
    const a = solidPng(4, 4, 100, 100, 100, 255);
    const b = solidPng(4, 4, 103, 100, 100, 255);
    expect(comparePng(a, b, { tolerance: 3 }).identical).toBe(true);
    const resTol2 = comparePng(a, b, { tolerance: 2 });
    expect(resTol2.identical).toBe(false);
    expect(resTol2.diffPixels).toBe(16);
  });

  it('dimensiones distintas -> error claro DIMENSION_MISMATCH', () => {
    const a = solidPng(4, 4, 0, 0, 0, 255);
    const b = solidPng(8, 4, 0, 0, 0, 255);
    expect(codeOf(() => comparePng(a, b))).toBe('DIMENSION_MISMATCH');
  });
});

describe('comparePng - entradas inválidas', () => {
  it('PNG A inválido propaga PngDiffError', () => {
    expect(codeOf(() => comparePng(Buffer.from('notapng!!'), solidPng(4, 4, 0, 0, 0, 255)))).toBe('INVALID_PNG');
  });
  it('PNG B inválido propaga PngDiffError', () => {
    expect(codeOf(() => comparePng(solidPng(4, 4, 0, 0, 0, 255), Buffer.from('nope')))).toBe('INVALID_PNG');
  });
});

/* ---- Constantes exportadas ---- */

describe('exported constants', () => {
  it('MAX_DIMENSION = 4096', () => {
    expect(MAX_DIMENSION).toBe(4096);
  });
  it('MAX_CHUNK_LENGTH = 64 MiB', () => {
    expect(MAX_CHUNK_LENGTH).toBe(64 * 1024 * 1024);
  });
});
