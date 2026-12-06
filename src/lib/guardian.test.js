/**
 * @file src/lib/guardian.test.js
 * @description Tests del núcleo puro del guardian (Fase A).
 * Taxonomía, estados, gate, aplicable, saneado de rutas.
 * Usa filesystem real (fs.mkdtemp / fs.remove), sin mocks de fs.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  ESTADO,
  REASON_CODE,
  CAPA_PRECEDENCIA,
  CONTEXT_SIGNALS,
  PREDICADO_TIPOS,
  GATE_MODE,
  APLICADO_POR,
  sanearRutaFuente,
  analizarConflictosCapas,
  estadoRegla,
  esAplicable,
  evaluarGate,
  buildResultado,
  buildWriteGate,
  buildContextManifest,
  validarArtefactoDestino,
  validarDescriptor,
} from './guardian.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let tmpDir;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(require('os').tmpdir(), 'g360-guardian-test-'));
});

afterEach(async () => {
  await fs.remove(tmpDir);
});

describe('Taxonomía cerrada', () => {
  it('expone los 4 estados del guardian', () => {
    expect(ESTADO.EVIDENCIA_APLICA).toBe('EVIDENCIA_APLICA');
    expect(ESTADO.NO_VERIFICADO).toBe('NO_VERIFICADO');
    expect(ESTADO.ERROR_NO_EVIDENCIA).toBe('ERROR_NO_EVIDENCIA');
    expect(ESTADO.NO_APLICABLE).toBe('NO_APLICABLE');
  });

  it('expone el catálogo cerrado de reason_code (6 códigos)', () => {
    expect(Object.values(REASON_CODE).sort()).toEqual([
      'CONFLICTO_ENTRE_CAPAS',
      'EVIDENCIA_AMBIGUA',
      'INYECCION_DETECTADA',
      'ARTEFACTO_INVALIDO',
      'SENAL_NO_PERMITIDA',
      'SIN_EVIDENCIA',
    ].sort());
  });

  it('expone precedencia de capas: repo > ecosistema > global > harness', () => {
    expect(CAPA_PRECEDENCIA.repo).toBeGreaterThan(CAPA_PRECEDENCIA.ecosistema);
    expect(CAPA_PRECEDENCIA.ecosistema).toBeGreaterThan(CAPA_PRECEDENCIA.global);
    expect(CAPA_PRECEDENCIA.global).toBeGreaterThan(CAPA_PRECEDENCIA.harness);
  });

  it('expone modos de gate: informativo y bloqueante', () => {
    expect(GATE_MODE.INFORMATIVO).toBe('informativo');
    expect(GATE_MODE.BLOQUEANTE).toBe('bloqueante');
  });

  it('expone señales de contexto cerradas (5)', () => {
    expect(CONTEXT_SIGNALS).toEqual([
      'top-level',
      'blockquote',
      'fenced-code',
      'example-heading',
      'third-party-citation',
    ]);
  });

  it('expone predicados declarativos cerrados (6)', () => {
    expect(PREDICADO_TIPOS).toEqual([
      'ruta-existe',
      'encabezado-presente',
      'lista-no-vacia',
      'seccion-presente',
      'contiene-texto',
      'sin-patron',
    ]);
  });
});

describe('Saneado de rutas (ruta_fuente)', () => {
  it('normaliza separadores de Windows a /', () => {
    expect(sanearRutaFuente('src\\commands\\audit.js')).toBe('src/commands/audit.js');
  });

  it('rechaza rutas absolutas (empieza con /)', () => {
    expect(() => sanearRutaFuente('/etc/passwd')).toThrow(/ruta absoluta/);
  });

  it('rechaza rutas absolutas de Windows (letra de unidad)', () => {
    expect(() => sanearRutaFuente('C:\\Windows\\System32')).toThrow(/ruta absoluta/);
  });

  it('rechaza segmentos .. (path traversal)', () => {
    expect(() => sanearRutaFuente('../../etc/passwd')).toThrow(/\.\./);
    expect(() => sanearRutaFuente('foo/../../bar')).toThrow(/\.\./);
  });

  it('elimina segmentos . (sin ..)', () => {
    expect(sanearRutaFuente('./src/./commands/lib/guardian.js')).toBe('src/commands/lib/guardian.js');
    expect(sanearRutaFuente('src//commands//lib//guardian.js')).toBe('src/commands/lib/guardian.js');
  });

  it('rechaza ruta vacía', () => {
    expect(() => sanearRutaFuente('')).toThrow(/ruta vacía/);
  });

  it('valida contra raíz: ruta dentro de la raíz es válida', async () => {
    const sub = path.join(tmpDir, 'sub');
    await fs.mkdirp(sub);
    expect(sanearRutaFuente('sub/archivo.txt', sub)).toBe('sub/archivo.txt');
    expect(sanearRutaFuente('src/cli.js', tmpDir)).toBe('src/cli.js');
  });

  it('valida contra raíz: ruta que escaparía con .. es rechazada', () => {
    const fueraRel = '../fuera-de-raiz.txt';
    expect(() => sanearRutaFuente(fueraRel, tmpDir)).toThrow(/\.\./);
  });
});

describe('Estado de regla', () => {
  it('evidencia + sin conflicto => EVIDENCIA_APLICA', () => {
    expect(estadoRegla({ evidencia: true, conflicto: false, error: false })).toBe(ESTADO.EVIDENCIA_APLICA);
  });

  it('error => ERROR_NO_EVIDENCIA (sea cual sea el resto)', () => {
    expect(estadoRegla({ error: true, evidencia: true })).toBe(ESTADO.ERROR_NO_EVIDENCIA);
    expect(estadoRegla({ error: true, conflicto: false })).toBe(ESTADO.ERROR_NO_EVIDENCIA);
  });

  it('sin evidencia ni error => NO_VERIFICADO', () => {
    expect(estadoRegla({})).toBe(ESTADO.NO_VERIFICADO);
    expect(estadoRegla({ evidencia: false, conflicto: false })).toBe(ESTADO.NO_VERIFICADO);
  });

  it('evidencia + conflicto => NO_APLICABLE', () => {
    expect(estadoRegla({ evidencia: true, conflicto: true })).toBe(ESTADO.NO_APLICABLE);
  });
});

describe('esAplicable (derivado)', () => {
  it('EVIDENCIA_APLICA y sin conflicto => aplicable true', () => {
    expect(esAplicable(ESTADO.EVIDENCIA_APLICA, false)).toBe(true);
  });

  it('EVIDENCIA_APLICA con conflicto => aplicable false', () => {
    expect(esAplicable(ESTADO.EVIDENCIA_APLICA, true)).toBe(false);
  });

  it('cualquier otro estado => aplicable false', () => {
    expect(esAplicable(ESTADO.NO_VERIFICADO, false)).toBe(false);
    expect(esAplicable(ESTADO.ERROR_NO_EVIDENCIA, false)).toBe(false);
    expect(esAplicable(ESTADO.NO_APLICABLE, false)).toBe(false);
  });
});

describe('Gate del guardian', () => {
  const reglaCriticaMandatoria = {
    id: 'regla-1',
    estado: ESTADO.EVIDENCIA_APLICA,
    aplicable: true,
    severidad: 'CRITICO',
    obligatoriedad: 'mandatoria',
    capa: 'repo',
  };

  it('modo informativo: sin fallos => ok', () => {
    const r = evaluarGate([], { mode: GATE_MODE.INFORMATIVO });
    expect(r.resultado).toBe('ok');
    expect(r.fallidos).toEqual([]);
  });

  it('ERROR_NO_EVIDENCIA + mandatoria => fallido (modo informativo)', () => {
    const r = evaluarGate([
      { ...reglaCriticaMandatoria, estado: ESTADO.ERROR_NO_EVIDENCIA },
    ], { mode: GATE_MODE.INFORMATIVO });
    expect(r.resultado).toBe('fallido');
    expect(r.fallidos).toContain('regla-1');
  });

  it('CRITICO + EVIDENCIA_APLICA + aplicable + mandatoria + bloqueante => fallido', () => {
    const r = evaluarGate([reglaCriticaMandatoria], { mode: GATE_MODE.BLOQUEANTE });
    expect(r.resultado).toBe('fallido');
    expect(r.fallidos).toContain('regla-1');
  });

  it('CRITICO + EVIDENCIA_APLICA + aplicable + mandatoria + informativo => ok', () => {
    const r = evaluarGate([reglaCriticaMandatoria], { mode: GATE_MODE.INFORMATIVO });
    expect(r.resultado).toBe('ok');
  });

  it('no crítico + bloqueante => ok', () => {
    const r = evaluarGate([
      { ...reglaCriticaMandatoria, severidad: 'ALTO' },
    ], { mode: GATE_MODE.BLOQUEANTE });
    expect(r.resultado).toBe('ok');
  });
});

describe('buildResultado (determinista)', () => {
  const reglas = [
    { id: 'zeta', titulo: 'Zeta', capa: 'repo', severidad: 'ALTO', obligatoriedad: 'opcional' },
    { id: 'alfa', titulo: 'Alfa', capa: 'global', severidad: 'CRITICO', obligatoriedad: 'mandatoria' },
  ];

  it('ordena las reglas por id de forma estable', () => {
    const r = buildResultado({ reglas });
    expect(r.reglas.map((g) => g.id)).toEqual(['alfa', 'zeta']);
  });

  it('generado_en es inyectable', () => {
    const fijo = '2026-01-01T00:00:00.000Z';
    const r = buildResultado({ reglas, generado_en: fijo });
    expect(r.generado_en).toBe(fijo);
  });

  it('generado_en opcional: usa now si no se inyecta', () => {
    const r = buildResultado({ reglas });
    expect(typeof r.generado_en).toBe('string');
    expect(r.generado_en.length).toBeGreaterThan(0);
  });

  it('no incluye inyecciones (read-only)', () => {
    const r = buildResultado({ reglas });
    expect(r.inyecciones).toEqual([]);
  });

  it('calcula aplicable derivado para cada regla', () => {
    const conflictos = new Map();
    const r = buildResultado({ reglas, conflictos });
    const alfa = r.reglas.find((g) => g.id === 'alfa');
    expect(alfa.aplicable).toBe(false); // sin evidencia => NO_VERIFICADO => no aplicable
  });

  it('gate_elegible: solo aplicable + mandatoria + CRITICO es elegible', () => {
    const conflictos = new Map();
    const reglas = [
      { id: 'crit-mand', capa: 'repo', severidad: 'CRITICO', obligatoriedad: 'mandatoria' },
      { id: 'alto-mand', capa: 'repo', severidad: 'ALTO', obligatoriedad: 'mandatoria' },
      { id: 'crit-opc', capa: 'repo', severidad: 'CRITICO', obligatoriedad: 'opcional' },
    ];
    // Sin evidencia => NO_VERIFICADO => aplicable=false => gate_elegible=false para todos
    const r = buildResultado({ reglas, conflictos });
    for (const g of r.reglas) expect(g.gate_elegible).toBe(false);
  });

  it('gate_elegible: aplicable=true con evidencia + mandatoria + CRITICO => true', () => {
    const conflictos = new Map();
    const evidencias = [
      { id: 'crit-mand', evidencia: true },
      { id: 'alto-mand', evidencia: true },
      { id: 'crit-opc', evidencia: true },
    ];
    const reglas = [
      { id: 'crit-mand', capa: 'repo', severidad: 'CRITICO', obligatoriedad: 'mandatoria' },
      { id: 'alto-mand', capa: 'repo', severidad: 'ALTO', obligatoriedad: 'mandatoria' },
      { id: 'crit-opc', capa: 'repo', severidad: 'CRITICO', obligatoriedad: 'opcional' },
    ];
    const r = buildResultado({ reglas, evidencias, conflictos });
    const porId = Object.fromEntries(r.reglas.map((g) => [g.id, g]));
    // OPCIONAL con evidencia => aplicable=true pero gate_elegible=false
    expect(porId['crit-opc'].aplicable).toBe(true);
    expect(porId['crit-opc'].gate_elegible).toBe(false);
    // CRITICO + mandatoria + aplicable => gate_elegible=true
    expect(porId['crit-mand'].gate_elegible).toBe(true);
    // ALTO (no critico) aunque mandatoria y aplicable => gate_elegible=false
    expect(porId['alto-mand'].gate_elegible).toBe(false);
  });

  it('gate_elegible: conflicto invalida aplicable y gate_elegible', () => {
    const conflictos = new Map([['crit-mand', { descriptor: {}, conflicto: true, capas: ['repo'] }]]);
    const evidencias = [{ id: 'crit-mand', evidencia: true }];
    const reglas = [
      { id: 'crit-mand', capa: 'repo', severidad: 'CRITICO', obligatoriedad: 'mandatoria' },
    ];
    const r = buildResultado({ reglas, evidencias, conflictos });
    expect(r.reglas[0].aplicable).toBe(false);
    expect(r.reglas[0].gate_elegible).toBe(false);
  });
});

describe('validarDescriptor', () => {
  it('acepta descriptor válido sin validate (schema no cargado)', () => {
    expect(validarDescriptor({ id: 'regla-1' })).toBe(true);
  });
});

describe('Schema del guardian (archivo)', () => {
  it('el schema existe y es JSON válido', async () => {
    const schemaPath = path.join(__dirname, '..', 'schemas', 'guardian-schema.json');
    const schema = await fs.readJson(schemaPath);
    expect(schema.title).toBe('G360 Guardian Rule Descriptor');
    expect(schema.required).toContain('id');
    expect(schema.required).toContain('evidence_rules');
  });
});

describe('Write-gate (buildWriteGate)', () => {
  it('aplicado_por es siempre human', () => {
    const gate = buildWriteGate({ aplicado: true, aprobadoPor: 'ana' });
    expect(gate.aplicado_por).toBe('human');
  });

  it('aprobado_por requerido y no vacio lanza error', () => {
    expect(() => buildWriteGate({ aplicado: true, aprobadoPor: '' })).toThrow(/aprobado_por/);
    expect(() => buildWriteGate({ aplicado: true, aprobadoPor: undefined })).toThrow(/aprobado_por/);
  });

  it('aprobado_en es ISO y detectado=true si aplicado=true', () => {
    const fijo = '2026-01-01T00:00:00.000Z';
    const gate = buildWriteGate({
      aplicado: true,
      aprobadoPor: 'ana',
      aprobadoEn: fijo,
    });
    expect(gate.aprobado_en).toBe(fijo);
    expect(gate.detectado).toBe(true);
    expect(gate.aplicado).toBe(true);
  });

  it('detectado=false si aplicado=false (default)', () => {
    const gate = buildWriteGate({ aprobadoPor: 'ana' });
    expect(gate.detectado).toBe(false);
    expect(gate.aplicado).toBe(false);
  });

  it('generado_en es opcional e inyectable', () => {
    const fijo = '2026-06-15T12:00:00.000Z';
    const gate = buildWriteGate({ aplicado: true, aprobadoPor: 'ana', generadoEn: fijo });
    expect(gate.generado_en).toBe(fijo);
  });

  it('generado_en default es string ISO si no se inyecta', () => {
    const gate = buildWriteGate({ aplicado: true, aprobadoPor: 'ana' });
    expect(typeof gate.generado_en).toBe('string');
    expect(new Date(gate.generado_en).toISOString()).toBe(gate.generado_en);
  });

  it('artefacto_destino validado contra destino_raiz', async () => {
    const sub = path.join(tmpDir, 'sub');
    await fs.mkdirp(sub);
    const gate = buildWriteGate({
      aplicado: true,
      aprobadoPor: 'ana',
      artefactoDestino: 'archivo.txt',
      destinoRaiz: sub,
    });
    expect(gate.artefacto_destino).toBe('archivo.txt');
    expect(gate.destino_raiz).toBe(sub);
  });

  it('artefacto_destino fuera de la raíz lanza error', () => {
    expect(() =>
      buildWriteGate({
        aplicado: true,
        aprobadoPor: 'ana',
        artefactoDestino: '../fuera.txt',
        destinoRaiz: tmpDir,
      })
    ).toThrow(/\.\./);
  });

  it('sin artefacto_destino no incluye la propiedad', () => {
    const gate = buildWriteGate({ aplicado: true, aprobadoPor: 'ana' });
    expect(gate).not.toHaveProperty('artefacto_destino');
  });
});

describe('APLICADO_POR constante', () => {
  it('es igual a human', () => {
    expect(APLICADO_POR).toBe('human');
  });
});

describe('buildContextManifest', () => {
  it('genera context_manifest con generado_en', () => {
    const m = buildContextManifest({});
    expect(m).toHaveProperty('context_manifest');
    expect(typeof m.context_manifest.generado_en).toBe('string');
  });

  it('generado_en inyectable', () => {
    const fijo = '2026-03-03T03:03:03.000Z';
    const m = buildContextManifest({ generadoEn: fijo });
    expect(m.context_manifest.generado_en).toBe(fijo);
  });

  it('incluye contexto cuando se provee', () => {
    const m = buildContextManifest({ contexto: { targetDir: '.', mode: 'informativo' } });
    expect(m.context_manifest.contexto).toEqual({ targetDir: '.', mode: 'informativo' });
  });

  it('sin contexto no incluye la propiedad contexto', () => {
    const m = buildContextManifest({});
    expect(m.context_manifest).not.toHaveProperty('contexto');
  });
});
