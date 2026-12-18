/**
 * @file png-diff.js
 * @description Decodificador PNG mínimo + comparador de píxeles (ADV-008 / E8).
 * Solo usa node:zlib. No depende de librerías externas.
 *
 * Matriz soportada: PNG 8-bit, color type 2 (RGB) y 6 (RGBA), sin entrelazar
 * (interlace = 0). Cualquier otro (indexado/gris/16-bit/entrelazado) lanza
 * PngDiffError con code = 'UNSUPPORTED_PNG', que el comando mapea a exit 2.
 *
 * Límites de seguridad (nunca crash): ancho/alto ≤ 4096, chunk length ≤ 64 MiB,
 * y inflateSync acotado por maxOutputLength calculado.
 */

import { inflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Límite de longitud de datos por chunk (64 MiB). Documentado en ADV-008/E8. */
export const MAX_CHUNK_LENGTH = 64 * 1024 * 1024;

/** Límite de ancho y alto en píxeles. */
export const MAX_DIMENSION = 4096;

/** Límite razonable de píxeles totales para evitar bomb zlib/desbordamiento. */
export const MAX_TOTAL_PIXELS = MAX_DIMENSION * MAX_DIMENSION;

const COLOR_TYPE_RGB = 2;
const COLOR_TYPE_RGBA = 6;
const BIT_DEPTH_8 = 8;
const INTERLACE_NONE = 0;

/** Byte por píxel según color type (solo los soportados). */
function bytesPerPixel(colorType) {
  return colorType === COLOR_TYPE_RGB ? 3 : 4;
}

/**
 * Error tipado para PNG. `code` permite mapear a exit codes en el comando.
 * @extends Error
 */
export class PngDiffError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'PngDiffError';
    this.code = code;
  }
}

/**
 * CRC32 (tabla, polinomio 0xEDB88320). Usado para validar chunks.
 * @param {Buffer} data
 * @returns {number} valor CRC32 sin signo
 */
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
 * Lee un entero big-endian de 32 bits.
 * @param {Buffer} buf
 * @param {number} off
 * @returns {number}
 */
function readUInt32BE(buf, off) {
  return ((buf[off] << 24) | (buf[off + 1] << 16) | (buf[off + 2] << 8) | buf[off + 3]) >>> 0;
}

/**
 * Valida la firma PNG (primeros 8 bytes).
 * @param {Buffer} buf
 * @throws {PngDiffError} code 'INVALID_PNG'
 */
function validateSignature(buf) {
  if (buf.length < 8) {
    throw new PngDiffError('PNG demasiado corto: falta la firma', 'INVALID_PNG');
  }
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== PNG_SIGNATURE[i]) {
      throw new PngDiffError('Firma PNG inválida', 'INVALID_PNG');
    }
  }
}

/**
 * Parsea chunks PNG hasta encontrar IEND (o fin de buffer).
 * Devuelve { ihdr, idat: Buffer[] }. Valida CRC de cada chunk.
 * @param {Buffer} buf
 * @returns {{ihdr: Object, idat: Array<Buffer>}}
 */
function parseChunks(buf) {
  let off = 8;
  const idatParts = [];
  let ihdr = null;

  while (off < buf.length) {
    if (off + 4 > buf.length) {
      throw new PngDiffError('Chunk incompleto: falta longitud', 'INVALID_PNG');
    }
    const length = readUInt32BE(buf, off);
    if (length > MAX_CHUNK_LENGTH) {
      throw new PngDiffError(
        `Chunk demasiado largo: ${length} bytes (máx ${MAX_CHUNK_LENGTH})`,
        'INVALID_PNG'
      );
    }
    const typeStart = off + 4;
    const typeEnd = typeStart + 4;
    if (typeEnd > buf.length) {
      throw new PngDiffError('Chunk incompleto: falta tipo', 'INVALID_PNG');
    }
    const type = buf.slice(typeStart, typeEnd).toString('ascii');
    const dataStart = typeEnd;
    const dataEnd = dataStart + length;
    const crcStart = dataEnd;
    const crcEnd = crcStart + 4;
    if (crcEnd > buf.length) {
      throw new PngDiffError(`Chunk incompleto: falta datos/CRC de ${type}`, 'INVALID_PNG');
    }
    const data = buf.subarray(dataStart, dataEnd);
    const crcStored = readUInt32BE(buf, crcStart);
    const crcCalc = crc32(Buffer.concat([buf.subarray(typeStart, typeEnd), data]));
    if (crcCalc !== crcStored) {
      throw new PngDiffError(`CRC inválida en chunk ${type}`, 'INVALID_PNG');
    }

    if (type === 'IHDR') {
      ihdr = parseIhdr(data);
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'IEND') {
      break;
    }

    off = crcEnd;
  }

  if (!ihdr) {
    throw new PngDiffError('Falta chunk IHDR', 'INVALID_PNG');
  }
  if (idatParts.length === 0) {
    throw new PngDiffError('Falta chunk IDAT', 'INVALID_PNG');
  }

  return { ihdr, idat: idatParts };
}

/**
 * Parsea los 13 bytes de datos del chunk IHDR y valida la matriz soportada.
 * @param {Buffer} data
 * @returns {{width, height, bitDepth, colorType, compression, filter, interlace}}
 */
function parseIhdr(data) {
  if (data.length !== 13) {
    throw new PngDiffError('IHDR debe tener exactamente 13 bytes', 'INVALID_PNG');
  }
  const width = readUInt32BE(data, 0);
  const height = readUInt32BE(data, 4);
  const bitDepth = data[8];
  const colorType = data[9];
  const compression = data[10];
  const filter = data[11];
  const interlace = data[12];

  if (width === 0 || height === 0) {
    throw new PngDiffError('Dimensiones PNG deben ser > 0', 'INVALID_PNG');
  }
  if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new PngDiffError(
      `Dimensiones exceden el límite ${MAX_DIMENSION}x${MAX_DIMENSION}: ${width}x${height}`,
      'IMAGE_TOO_LARGE'
    );
  }
  if ((width | 0) !== width || (height | 0) !== height) {
    throw new PngDiffError('Dimensiones PNG no enteras', 'INVALID_PNG');
  }
  if (width * height > MAX_TOTAL_PIXELS) {
    throw new PngDiffError(
      `Demasiados píxeles: ${width * height} (máx ${MAX_TOTAL_PIXELS})`,
      'IMAGE_TOO_LARGE'
    );
  }
  if (compression !== 0) {
    throw new PngDiffError(`Método de compresión no soportado: ${compression}`, 'UNSUPPORTED_PNG');
  }
  if (filter !== 0) {
    throw new PngDiffError(`Método de filtro no soportado: ${filter}`, 'UNSUPPORTED_PNG');
  }
  if (interlace !== INTERLACE_NONE) {
    throw new PngDiffError(`Entrelazado no soportado: ${interlace}`, 'UNSUPPORTED_PNG');
  }
  if (bitDepth !== BIT_DEPTH_8) {
    throw new PngDiffError(`Profundidad de bits no soportada: ${bitDepth} (solo 8)`, 'UNSUPPORTED_PNG');
  }
  if (colorType !== COLOR_TYPE_RGB && colorType !== COLOR_TYPE_RGBA) {
    throw new PngDiffError(`Tipo de color no soportado: ${colorType} (solo 2=RGB y 6=RGBA)`, 'UNSUPPORTED_PNG');
  }

  return { width, height, bitDepth, colorType, compression, filter, interlace };
}

/**
 * Decodifica un buffer PNG a RGBA canónico (Uint8Array, 4 bytes por píxel).
 * @param {Buffer} buffer
 * @returns {{width, height, data: Uint8Array}}
 */
export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new PngDiffError('decodePng requiere un Buffer', 'INVALID_PNG');
  }
  validateSignature(buffer);
  const { ihdr, idat: idatParts } = parseChunks(buffer);
  const { width, height, colorType } = ihdr;
  const bpp = bytesPerPixel(colorType);
  const compressed = Buffer.concat(idatParts);

  // Límite de salida acotado (anti-bomb zlib). 4096x4096x4 bytes + filtros
  // nunca supera ~68 MiB; usamos 256 MiB como tope absoluto. maxOutputLength
  // no se ajusta al tamaño exacto para evitar que zlib rellene con ceros al
  // alcanzar el límite; validamos la longitud esperada después del inflate.
  const MAX_INFLATE = 256 * 1024 * 1024;
  const inflated = inflateSync(compressed, { maxOutputLength: MAX_INFLATE });
  const expected = height * (1 + width * bpp);
  if (inflated.length < expected) {
    throw new PngDiffError('Datos IDAT insuficientes para los scanlines', 'INVALID_PNG');
  }

  return unfilterScanlines(inflated.subarray(0, expected), width, height, bpp);
}

/**
 * Aplica los filtros PNG (0..4) sobre los scanlines y devuelve RGBA canónico.
 * @param {Buffer} inflated
 * @param {number} width
 * @param {number} height
 * @param {number} bpp
 * @returns {{width, height, data: Uint8Array}}
 */
function unfilterScanlines(inflated, width, height, bpp) {
  const stride = width * bpp;
  const rowBytes = 1 + stride;
  if (inflated.length < height * rowBytes) {
    throw new PngDiffError('Datos IDAT insuficientes para los scanlines', 'INVALID_PNG');
  }

  const out = new Uint8Array(width * height * 4);
  const prev = new Uint8Array(stride);

  let si = 0; // índice en inflated
  let oi = 0; // índice en out
  for (let y = 0; y < height; y++) {
    const filter = inflated[si++];
    const row = new Uint8Array(stride);
    for (let x = 0; x < stride; x++) {
      const raw = inflated[si++];
      const left = x >= bpp ? row[x - bpp] : 0;
      const up = prev[x];
      const upLeft = x >= bpp ? prev[x - bpp] : 0;
      row[x] = paethUnfilter(filter, raw, left, up, upLeft);
    }
    // Canonicalizar a RGBA: RGB -> replicar alpha=255; RGBA -> tal cual.
    for (let x = 0; x < width; x++) {
      const s = x * bpp;
      const d = oi;
      out[d] = row[s];
      out[d + 1] = row[s + 1];
      out[d + 2] = row[s + 2];
      out[d + 3] = bpp === 4 ? row[s + 3] : 255;
      oi += 4;
    }
    prev.set(row);
  }

  return { width, height, data: out };
}

/**
 * Filtros PNG (RFC 2083, anexo):
 * 0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth. Valor devuelto en 0..255.
 * @param {number} filter
 * @param {number} raw
 * @param {number} left
 * @param {number} up
 * @param {number} upLeft
 * @returns {number}
 */
function paethUnfilter(filter, raw, left, up, upLeft) {
  switch (filter) {
    case 0:
      return raw;
    case 1:
      return (raw + left) & 0xff;
    case 2:
      return (raw + up) & 0xff;
    case 3:
      return (raw + Math.floor((left + up) / 2)) & 0xff;
    case 4: {
      const p = left + up - upLeft;
      const pa = Math.abs(p - left);
      const pb = Math.abs(p - up);
      const pc = Math.abs(p - upLeft);
      const pr = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      return (raw + pr) & 0xff;
    }
    default:
      throw new PngDiffError(`Filtro PNG no soportado: ${filter}`, 'UNSUPPORTED_PNG');
  }
}

/**
 * Compara dos PNGs decodificados. Devuelve métricas de diferencia.
 * @param {Buffer} bufA
 * @param {Buffer} bufB
 * @param {{tolerance?: number}} [options]
 * @returns {{width, height, totalPixels, diffPixels, ratio, identical}}
 */
export function comparePng(bufA, bufB, { tolerance = 0 } = {}) {
  const a = decodePng(bufA);
  const b = decodePng(bufB);

  if (a.width !== b.width || a.height !== b.height) {
    throw new PngDiffError(
      `Dimensiones distintas: ${a.width}x${a.height} vs ${b.width}x${b.height}`,
      'DIMENSION_MISMATCH'
    );
  }

  const { width, height } = a;
  const totalPixels = width * height;
  const ta = a.data;
  const tb = b.data;
  let diffPixels = 0;

  for (let i = 0; i < totalPixels; i++) {
    const o = i * 4;
    if (
      Math.abs(ta[o] - tb[o]) > tolerance ||
      Math.abs(ta[o + 1] - tb[o + 1]) > tolerance ||
      Math.abs(ta[o + 2] - tb[o + 2]) > tolerance ||
      Math.abs(ta[o + 3] - tb[o + 3]) > tolerance
    ) {
      diffPixels++;
    }
  }

  const ratio = totalPixels === 0 ? 0 : diffPixels / totalPixels;
  return {
    width,
    height,
    totalPixels,
    diffPixels,
    ratio,
    identical: diffPixels === 0,
  };
}
