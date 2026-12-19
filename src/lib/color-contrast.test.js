import { describe, it, expect } from 'vitest';
import {
  parseColor,
  composite,
  relativeLuminance,
  contrastRatio,
  validateContrast,
} from './color-contrast.js';

describe('parseColor', () => {
  it('#rgb', () => {
    expect(parseColor('#f00')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
  });
  it('#rgba', () => {
    // '8' -> '88' = 136/255 ≈ 0.533
    expect(parseColor('#f008').a).toBeCloseTo(136 / 255, 4);
    expect(parseColor('#f008')).toMatchObject({ r: 255, g: 0, b: 0 });
  });
  it('#rrggbb', () => {
    expect(parseColor('#00ff00')).toEqual({ r: 0, g: 255, b: 0, a: 1 });
  });
  it('#rrggbbaa', () => {
    expect(parseColor('#0000ff80')).toEqual({ r: 0, g: 0, b: 255, a: 0.5019607843137255 });
  });
  it('rgb() con enteros', () => {
    expect(parseColor('rgb(10, 20, 30)')).toEqual({ r: 10, g: 20, b: 30, a: 1 });
  });
  it('rgba() con enteros y alpha 0..1', () => {
    expect(parseColor('rgba(10, 20, 30, 0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
  });
  it('rgb() con porcentajes', () => {
    expect(parseColor('rgb(50%, 0%, 100%)')).toEqual({ r: 128, g: 0, b: 255, a: 1 });
  });
  it('rgba() con porcentajes y alpha %', () => {
    expect(parseColor('rgba(100%, 50%, 0%, 50%)')).toEqual({ r: 255, g: 128, b: 0, a: 0.5 });
  });
  it('transparent', () => {
    expect(parseColor('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });
  it('espacios y mayúsculas', () => {
    expect(parseColor('  #ABC  ')).toEqual({ r: 170, g: 187, b: 204, a: 1 });
    expect(parseColor('RGBA(1, 2, 3, 0.25)')).toEqual({ r: 1, g: 2, b: 3, a: 0.25 });
  });
  it('inválidos devuelven null', () => {
    expect(parseColor('')).toBeNull();
    expect(parseColor(null)).toBeNull();
    expect(parseColor('#ggg')).toBeNull();
    expect(parseColor('#12')).toBeNull();
    expect(parseColor('rgb(1,2)')).toBeNull();
    expect(parseColor('hsla(0,0,0,0)')).toBeNull();
    expect(parseColor('#xyzw')).toBeNull();
    expect(parseColor('notacolor')).toBeNull();
  });
  it('clampa valores fuera de rango', () => {
    expect(parseColor('rgb(300, -5, 256)')).toEqual({ r: 255, g: 0, b: 255, a: 1 });
    expect(parseColor('rgba(0, 0, 0, 1.5)')).toEqual({ r: 0, g: 0, b: 0, a: 1 });
    expect(parseColor('rgba(0, 0, 0, -0.3)')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
  });
});

describe('composite', () => {
  it('50% blanco sobre negro -> gris 128', () => {
    const fg = { r: 255, g: 255, b: 255, a: 0.5 };
    const bg = { r: 0, g: 0, b: 0, a: 1 };
    expect(composite(fg, bg)).toEqual({ r: 128, g: 128, b: 128, a: 1 });
  });
  it('alpha 1 devuelve fg', () => {
    expect(composite({ r: 1, g: 2, b: 3, a: 1 }, { r: 9, g: 9, b: 9, a: 1 })).toEqual({
      r: 1, g: 2, b: 3, a: 1,
    });
  });
  it('alpha 0 devuelve bg', () => {
    expect(composite({ r: 1, g: 2, b: 3, a: 0 }, { r: 9, g: 9, b: 9, a: 1 })).toEqual({
      r: 9, g: 9, b: 9, a: 1,
    });
  });
  it('resultado siempre opaco', () => {
    const c = composite({ r: 10, g: 20, b: 30, a: 0.7 }, { r: 1, g: 2, b: 3, a: 1 });
    expect(c.a).toBe(1);
  });
});

describe('relativeLuminance', () => {
  it('blanco = 1, negro = 0', () => {
    expect(relativeLuminance('#fff')).toBeCloseTo(1, 6);
    expect(relativeLuminance('#000')).toBeCloseTo(0, 6);
  });
  it('gris medio 50% -> ~0.215', () => {
    expect(relativeLuminance('#808080')).toBeCloseTo(0.2159, 4);
  });
  it('objeto {r,g,b,a} funciona', () => {
    expect(relativeLuminance({ r: 255, g: 255, b: 255, a: 1 })).toBeCloseTo(1, 6);
  });
  it('inválido -> null', () => {
    expect(relativeLuminance('nope')).toBeNull();
  });
});

describe('contrastRatio', () => {
  it('blanco/negro = 21', () => {
    expect(contrastRatio('#fff', '#000')).toBeCloseTo(21, 2);
  });
  it('ratio simétrico', () => {
    expect(contrastRatio('#000', '#fff')).toBe(contrastRatio('#fff', '#000'));
  });
  it('mismo color = 1', () => {
    expect(contrastRatio('#ff0000', '#ff0000')).toBeCloseTo(1, 6);
  });
  it('conocido 4.5-ish: #767676 sobre blanco', () => {
    expect(contrastRatio('#767676', '#fff')).toBeCloseTo(4.54, 2);
  });
  it('alpha se compone sobre blanco por defecto', () => {
    // 0.5 negro sobre blanco -> #808080 (Math.round(127.5)=128)
    expect(contrastRatio('rgba(0,0,0,0.5)', '#fff')).toBeCloseTo(
      contrastRatio('#808080', '#fff'),
      2
    );
  });
  it('inválido -> null', () => {
    expect(contrastRatio('nope', '#fff')).toBeNull();
    expect(contrastRatio('#fff', 'nope')).toBeNull();
  });
});

describe('validateContrast', () => {
  // Tokens sintéticos que CUMPLEN todos los pares fijos obligatorios
  // (sin campos semánticos, que se validan aparte y son difíciles de
  // satisfacer a 4.5 cuando el fondo es el mismo color semitransparente).
  const pass = {
    bg: '#000000',
    surface: '#111111',
    surfaceAlt: '#222222',
    text: '#ffffff',        // 21:1 sobre negro
    textMuted: '#cccccc',   // ~4.54:1 sobre #111111
    onAccent: '#000000',    // negro sobre verde puro -> 15.3:1
    accent: '#00ff00',
    accentHover: '#00ff00',
    accentActive: '#00ff00',
    focus: '#ffffff',       // 21:1 sobre surface oscuro -> >3
  };

  it('pasa con tokens sintéticos válidos (dark y light)', () => {
    const res = validateContrast({ dark: pass, light: pass });
    expect(res.ok).toBe(true);
    expect(res.issues).toEqual([]);
  });

  it('detecta fallos y reporta pair/fg/bg/ratio/required/theme', () => {
    const fail = { ...pass, text: '#111111' }; // texto casi negro sobre bg negro
    const res = validateContrast({ dark: fail, light: fail });
    expect(res.ok).toBe(false);
    const textBg = res.issues.find((i) => i.pair === 'text/bg' && i.theme === 'dark');
    expect(textBg).toBeDefined();
    expect(textBg.fg).toBe('#111111');
    expect(textBg.bg).toBe('#000000');
    expect(textBg.required).toBe(4.5);
    expect(typeof textBg.ratio).toBe('number');
    expect(textBg.ratio).toBeLessThan(4.5);
  });

  it('alpha: info sobre infoSoft compuesto sobre surface puede pasar', () => {
    const tokens = {
      dark: { ...pass, info: '#ffffff', infoSoft: 'rgba(0,0,0,0.05)' },
    };
    const res = validateContrast(tokens);
    // blanco sobre fondo casi negro compuesto -> pasa
    expect(res.ok).toBe(true);
  });

  it('alpha: info sobre infoSoft compuesto sobre surface puede fallar', () => {
    const tokens = {
      dark: { ...pass, info: '#111111', infoSoft: 'rgba(0,0,0,0.05)' },
    };
    const res = validateContrast(tokens);
    const issue = res.issues.find((i) => i.pair === 'info/infoSoft');
    expect(issue).toBeDefined();
    // D1: pares semánticos sobre *Soft requieren 3.0 (no 4.5).
    expect(issue.required).toBe(3);
  });

  it('focus vs surface >= 3:1 detecta fallo', () => {
    const tokens = { dark: { ...pass, focus: '#111111' } }; // gris oscuro sobre #111111 -> bajo
    const res = validateContrast(tokens);
    const focus = res.issues.find((i) => i.pair === 'focus/surface');
    expect(focus).toBeDefined();
    expect(focus.required).toBe(3);
    expect(focus.ratio).toBeLessThan(3);
  });

  it('disabled* exento (no se valida)', () => {
    const tokens = {
      dark: { ...pass, disabledText: '#000000', disabledBg: '#000000' },
    };
    const res = validateContrast(tokens);
    const disabled = res.issues.find((i) => i.pair.includes('disabled'));
    expect(disabled).toBeUndefined();
  });

  it('tema directo (sin dark/light) funciona', () => {
    const res = validateContrast(pass);
    expect(res.ok).toBe(true);
    expect(res.issues).toEqual([]);
  });
});
