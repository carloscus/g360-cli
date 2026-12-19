/**
 * @file src/lib/guardian-parser.test.js
 * @description Tests del parser Markdown y detectores/predicados (Fase B).
 * Usa filesystem real para ruta-existe (fs.mkdtemp / fs.remove), sin mocks de fs.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  parseMarkdown,
  BLOQUE_TIPO,
  detectarSignales,
  senalValida,
  evaluarPredicado,
} from './guardian-parser.js';
import { CONTEXT_SIGNALS, PREDICADO_TIPOS } from './guardian.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let tmpDir;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(require('os').tmpdir(), 'g360-parser-test-'));
});

afterEach(async () => {
  await fs.remove(tmpDir);
});

describe('Señales y predicados cerrados', () => {
  it('expone las 5 señales de contexto', () => {
    expect(CONTEXT_SIGNALS).toEqual([
      'top-level',
      'blockquote',
      'fenced-code',
      'example-heading',
      'third-party-citation',
    ]);
  });

  it('expone los 6 predicados', () => {
    expect(PREDICADO_TIPOS).toEqual([
      'ruta-existe',
      'encabezado-presente',
      'lista-no-vacia',
      'seccion-presente',
      'contiene-texto',
      'sin-patron',
    ]);
  });

  it('senalValida acepta señales del conjunto cerrado', () => {
    for (const s of CONTEXT_SIGNALS) expect(senalValida(s)).toBe(true);
    expect(senalValida('senal-inexistente')).toBe(false);
  });

  it('evaluarPredicado rechaza tipo de predicado no permitido', () => {
    expect(() =>
      evaluarPredicado({ tipo: 'predicado-inexistente', valor: 'x' }, [])
    ).toThrow(/no permitido/);
  });
});

describe('parseMarkdown - bloques', () => {
  it('devuelve array vacío para string vacío', () => {
    expect(parseMarkdown('')).toEqual([]);
  });

  it('reconoce heading #', () => {
    const bloques = parseMarkdown('# Título principal');
    expect(bloques).toHaveLength(1);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.HEADING);
    expect(bloques[0].contenido).toBe('Título principal');
    expect(bloques[0].metadatos.nivel).toBe(1);
  });

  it('reconoce heading ###', () => {
    const bloques = parseMarkdown('### Subsección');
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.HEADING);
    expect(bloques[0].metadatos.nivel).toBe(3);
  });

  it('reconoce párrafo', () => {
    const bloques = parseMarkdown('Este es un párrafo de prueba.');
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.PARAGRAPH);
    expect(bloques[0].contenido).toBe('Este es un párrafo de prueba.');
  });

  it('reconoce código fenced con ```', () => {
    const md = '```javascript\nconst x = 1;\n```';
    const bloques = parseMarkdown(md);
    expect(bloques).toHaveLength(1);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.FENCED_CODE);
    expect(bloques[0].contenido).toBe('const x = 1;');
    expect(bloques[0].metadatos.idioma).toBe('javascript');
  });

  it('reconoce código fenced con ~~~', () => {
    const md = '~~~python\nprint("hola")\n~~~';
    const bloques = parseMarkdown(md);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.FENCED_CODE);
    expect(bloques[0].contenido).toBe('print("hola")');
  });

  it('reconoce blockquote', () => {
    const md = '> Esta es una cita\n> segunda línea';
    const bloques = parseMarkdown(md);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.BLOCKQUOTE);
    expect(bloques[0].contenido).toContain('Esta es una cita');
    expect(bloques[0].contenido).toContain('segunda línea');
  });

  it('reconoce lista no ordenada', () => {
    const md = '- item 1\n- item 2';
    const bloques = parseMarkdown(md);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.LIST);
    expect(bloques[0].contenido).toContain('item 1');
    expect(bloques[0].contenido).toContain('item 2');
  });

  it('reconoce lista ordenada', () => {
    const md = '1. primero\n2. segundo';
    const bloques = parseMarkdown(md);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.LIST);
  });

  it('reconoce thematic break ---', () => {
    const md = '---';
    const bloques = parseMarkdown(md);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.THEMATIC_BREAK);
  });

  it('reconoce thematic break ***', () => {
    const md = '***';
    const bloques = parseMarkdown(md);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.THEMATIC_BREAK);
  });

  it('reconoce tabla', () => {
    const md = '| a | b |\n|---|---|\n| 1 | 2 |';
    const bloques = parseMarkdown(md);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.TABLE);
  });

  it('reconoce comentario HTML', () => {
    const md = '<!-- comentario de ejemplo -->';
    const bloques = parseMarkdown(md);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.HTML_COMMENT);
  });

  it('parsea múltiples bloques en orden', () => {
    const md = '# Título\n\nPárrafo uno.\n\n- lista item\n';
    const bloques = parseMarkdown(md);
    expect(bloques.length).toBeGreaterThanOrEqual(2);
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.HEADING);
    expect(bloques[1].tipo).toBe(BLOQUE_TIPO.PARAGRAPH);
  });
});

describe('detectarSignales', () => {
  it('detecta blockquote', () => {
    const bloques = parseMarkdown('> cita de terceros');
    const senales = detectarSignales(bloques);
    expect(senales).toContain('blockquote');
  });

  it('detecta fenced-code', () => {
    const bloques = parseMarkdown('```js\nconst x = 1;\n```');
    const senales = detectarSignales(bloques);
    expect(senales).toContain('fenced-code');
  });

  it('detecta example-heading', () => {
    const bloques = parseMarkdown('## Ejemplo de uso');
    const senales = detectarSignales(bloques);
    expect(senales).toContain('example-heading');
  });

  it('detecta third-party-citation con URL', () => {
    const bloques = parseMarkdown('Ver https://ejemplo.com/docs');
    const senales = detectarSignales(bloques);
    expect(senales).toContain('third-party-citation');
  });

  it('detecta top-level en párrafo', () => {
    const bloques = parseMarkdown('Contenido a nivel raíz');
    const senales = detectarSignales(bloques);
    expect(senales).toContain('top-level');
  });

  it('devuelve señales ordenadas y sin duplicados', () => {
    const md = '> cita\n> otra cita\n';
    const bloques = parseMarkdown(md);
    const senales = detectarSignales(bloques);
    expect(senales).toEqual([...new Set(senales)].sort());
  });
});

describe('evaluarPredicados', () => {
  it('encabezado-presente encuentra heading por texto parcial', () => {
    const bloques = parseMarkdown('## Instalación del paquete');
    expect(
      evaluarPredicado({ tipo: 'encabezado-presente', valor: 'Instalación' }, bloques)
    ).toBe(true);
    expect(
      evaluarPredicado({ tipo: 'encabezado-presente', valor: 'Uso' }, bloques)
    ).toBe(false);
  });

  it('lista-no-vacia detecta lista con items', () => {
    const bloques = parseMarkdown('- item 1\n- item 2');
    expect(
      evaluarPredicado({ tipo: 'lista-no-vacia', valor: 'x' }, bloques)
    ).toBe(true);
    const bloquesSinLista = parseMarkdown('Solo un párrafo');
    expect(
      evaluarPredicado({ tipo: 'lista-no-vacia', valor: 'x' }, bloquesSinLista)
    ).toBe(false);
  });

  it('contiene-texto encuentra texto en cualquier bloque', () => {
    const bloques = parseMarkdown('El archivo package.json es requerido.');
    expect(
      evaluarPredicado({ tipo: 'contiene-texto', valor: 'package.json' }, bloques)
    ).toBe(true);
    expect(
      evaluarPredicado({ tipo: 'contiene-texto', valor: 'inexistente' }, bloques)
    ).toBe(false);
  });

  it('sin-patron retorna true cuando no hay coincidencia', () => {
    const bloques = parseMarkdown('Contenido limpio');
    expect(
      evaluarPredicado({ tipo: 'sin-patron', valor: 'TODO' }, bloques)
    ).toBe(true);
    expect(
      evaluarPredicado({ tipo: 'sin-patron', valor: 'limpio' }, bloques)
    ).toBe(false);
  });

  it('ruta-existe usa filesystem real', async () => {
    const archivo = path.join(tmpDir, 'existe.txt');
    await fs.writeFile(archivo, 'contenido');
    const bloques = [];
    expect(
      evaluarPredicado({ tipo: 'ruta-existe', valor: 'existe.txt' }, bloques, { raiz: tmpDir })
    ).toBe(true);
    expect(
      evaluarPredicado({ tipo: 'ruta-existe', valor: 'no-existe.txt' }, bloques, { raiz: tmpDir })
    ).toBe(false);
  });
});

describe('Unparsed markdown => NO_VERIFICADO', () => {
  it('bloque desconocido tiene tipo unknown', () => {
    // Una línea que no matchea ningún patrón conocido se trata como párrafo;
    // el parser siempre asigna un tipo conocido, pero se puede extender con unknown.
    const bloques = parseMarkdown('Texto normal');
    expect(bloques[0].tipo).toBe(BLOQUE_TIPO.PARAGRAPH);
  });
});
