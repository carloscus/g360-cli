/**
 * @file src/commands/uninstall.js
 * @description Comando `g360 uninstall <app> [--apply] [--json] [--root <sandbox>] [--config keep|remove]`.
 * Desinstalación tipo Revo con manifiesto y cuarentena sobre src/lib/hygiene/** (Q-025a).
 * --root es opción no posicional. Sin --yes / prompts / TTY.
 * --apply confirma; --config remove autoriza config (default keep).
 */

import path from 'path';
import fs from 'fs-extra';
import chalk from 'chalk';
import {
  planificarUninstall,
  aplicarUninstall,
} from '../lib/hygiene/uninstall.js';

const COMANDO = 'uninstall';
const SCHEMA_VERSION = 1;
const CODIGOS_EXIT_2 = new Set([
  'NOMBRE_INVALIDO', 'NOMBRE_RESERVADO', 'MANIFIESTO_INVALIDO', 'MANIFIESTO_AUSENTE',
  'RUTA_INVALIDA', 'SIMBOLICO_RECHAZADO', 'DESTINO_INVALIDO', 'CUARANTENA_NO_DISPONIBLE',
]);

/**
 * Valida el valor de --config. Devuelve null si válido, o {codigo,mensaje} si inválido.
 * @param {string} valor
 * @returns {{codigo:string,mensaje:string}|null}
 */
function validarConfig(valor) {
  if (valor === 'keep' || valor === 'remove') return null;
  return {
    codigo: 'CONFIG_INVALIDO',
    mensaje: `Valor de --config inválido '${valor}': use 'keep' o 'remove'`,
  };
}

/**
 * Ejecuta la desinstalación (plan o apply) y devuelve {resultado, codigoSalida}.
 * @param {string} app
 * @param {Object} options { apply, json, root, config }
 * @returns {{resultado:Object|null, codigoSalida:number, error:{codigo,mensaje,ruta?}|null}}
 */
export async function uninstallAction(app, options = {}) {
  const { apply = false, json = false, root = null, config = 'keep' } = options;

  // --config valor inválido ⇒ error Commander exit 1
  const cfgErr = validarConfig(config);
  if (cfgErr) {
    return {
      resultado: null,
      codigoSalida: 1,
      error: { codigo: cfgErr.codigo, mensaje: cfgErr.mensaje, ruta: null },
    };
  }

  const ctx = { mode: root ? 'sandbox' : 'real', root: root || null, app };
  const opts = {
    modo: apply ? 'apply' : 'dry-run',
    config,
    nowMs: Date.now(),
    fs,
  };

  let resultado;
  let errorGlobal = null;
  if (apply) {
    const res = await aplicarUninstall(app, ctx, opts);
    resultado = res.resultado;
    errorGlobal = res.error;
  } else {
    const res = planificarUninstall(app, ctx, opts);
    resultado = res.plan;
    errorGlobal = res.error;
  }

  // Código de salida (precedencia 2 > 1 > 0).
  let codigoSalida = 0;
  if (errorGlobal) {
    codigoSalida = CODIGOS_EXIT_2.has(errorGlobal.codigo) ? 2 : 1;
  } else if (resultado) {
    if (resultado.estado === 'error') codigoSalida = 1;
    else if (resultado.estado === 'hallazgos') codigoSalida = 1;
    else codigoSalida = 0;
  }

  // Anexar error global al resultado para la salida.
  if (errorGlobal && resultado) {
    resultado.error = { codigo: errorGlobal.codigo, mensaje: errorGlobal.mensaje, ruta: errorGlobal.ruta || null };
  }

  return { resultado, codigoSalida, error: errorGlobal };
}

/**
 * Salida JSON pura (una sola línea en stdout).
 * @param {Object} resultado
 * @param {string} root
 */
function imprimirJson(resultado, root) {
  const doc = {
    schemaVersion: SCHEMA_VERSION,
    comando: COMANDO,
    modo: resultado.modo,
    app: resultado.app,
    root: root || null,
    estado: resultado.estado,
    acciones: (resultado.acciones || []).map((a) => ({
      path: a.path,
      origen: a.origen,
      role: a.role,
      accionSolicitada: a.accionSolicitada,
      accion: a.accion,
      resultado: a.resultado,
      destino: a.destino || null,
      motivo: a.motivo,
      hallazgos: (a.hallazgos || []).map((h) => ({
        codigo: h.codigo,
        mensaje: h.mensaje,
      })),
    })),
    manifiesto: {
      origen: resultado.manifiesto && resultado.manifiesto.origen,
      destino: resultado.manifiesto && resultado.manifiesto.destino,
      resultado: (resultado.manifiesto && resultado.manifiesto.resultado) || null,
    },
    cuarentena: {
      base: resultado.cuarentena && resultado.cuarentena.base,
      destino: resultado.cuarentena && resultado.cuarentena.destino,
      reservada: resultado.cuarentena && resultado.cuarentena.reservada,
      reservadoEn: resultado.cuarentena && resultado.cuarentena.reservadoEn,
      ttlDias: (resultado.cuarentena && resultado.cuarentena.ttlDias) || 30,
      autoBorrado: (resultado.cuarentena && resultado.cuarentena.autoBorrado) || false,
    },
    resumen: resultado.resumen || { planificados: 0, movidos: 0, conservados: 0, ausentes: 0, errores: 0 },
    hallazgos: (resultado.hallazgos || []).map((h) => ({
      codigo: h.codigo,
      severidad: h.severidad,
      mensaje: h.mensaje,
      ruta: h.ruta || null,
      rol: h.rol || null,
    })),
    errores: (resultado.errores || []).map((e) => ({
      codigo: e.codigo || (e.error && e.error.codigo),
      mensaje: e.mensaje || (e.error && e.error.mensaje),
      ruta: e.ruta || (e.error && e.error.ruta) || null,
      rol: e.rol || null,
    })),
    error: resultado.error || null,
  };
  console.log(JSON.stringify(doc));
}

/**
 * Salida humana legible.
 * @param {Object} resultado
 * @param {string} root
 */
function imprimirHumano(resultado, root) {
  const modoLabel = resultado.modo === 'apply' ? 'APPLY' : 'DRY-RUN';
  console.log(chalk.bold.cyan(`\n🗑️  g360 uninstall — ${modoLabel}\n`));
  console.log(chalk.gray(`Comando: ${COMANDO}  ·  App: ${resultado.app}  ·  --config: ${resultado.configRemove ? 'remove' : 'keep'}`));
  console.log(chalk.gray(`Raíz: ${root || '(real %APPDATA%/%LOCALAPPDATA%)'}\n`));

  if (resultado.error) {
    console.log(chalk.red(`❌ Error global: ${resultado.error.codigo} — ${resultado.error.mensaje}`));
    if (resultado.error.ruta) console.log(chalk.gray(`  Ruta: ${resultado.error.ruta}`));
  }

  console.log(chalk.bold('Manifiesto:'));
  const m = resultado.manifiesto || {};
  console.log(`  origen: ${m.origen || '—'}`);
  console.log(`  destino: ${m.destino || '—'}`);
  console.log(`  resultado: ${m.resultado || '—'}`);

  const c = resultado.cuarentena || {};
  console.log(chalk.bold('\nCuarentena:'));
  console.log(`  base: ${c.base || '—'}`);
  console.log(`  destino: ${c.destino || '—'}`);
  console.log(`  reservada: ${c.reservada === true ? 'sí' : 'no'}`);
  console.log(`  reservadoEn: ${c.reservadoEn || '—'}`);
  console.log(`  TTL: ${c.ttlDias || 30} días (auto-borrado: ${c.autoBorrado === true ? 'sí' : 'no'})`);

  console.log(chalk.bold('\nEntradas:'));
  const acciones = resultado.acciones || [];
  if (acciones.length === 0) {
    console.log(chalk.gray('  (ninguna entrada)'));
  } else {
    for (const a of acciones) {
      const icon = a.resultado === 'movido' ? '✅' : a.resultado === 'conservado' ? '⏸️' : a.resultado === 'ausente' ? '➖' : '❌';
      console.log(`  ${icon} [${a.role}] ${a.path} → ${a.accion} = ${a.resultado}`);
      if (a.destino) console.log(`      destino: ${a.destino}`);
      if (a.motivo) console.log(`      motivo: ${a.motivo}`);
      for (const h of (a.hallazgos || [])) {
        console.log(`      ⚠ ${h.codigo}: ${h.mensaje}`);
      }
    }
  }

  const r = resultado.resumen || {};
  console.log(chalk.bold('\nResumen:'));
  console.log(`  planificados: ${r.planificados}  ·  movidos: ${r.movidos}  ·  conservados: ${r.conservados}  ·  ausentes: ${r.ausentes}  ·  errores: ${r.errores}`);

  if (resultado.hallazgos && resultado.hallazgos.length > 0) {
    console.log(chalk.bold('\nHallazgos:'));
    for (const h of resultado.hallazgos) {
      console.log(`  ⚠ ${h.codigo}: ${h.mensaje}`);
    }
  }

  if (resultado.estado === 'hallazgos') {
    console.log(chalk.yellow('\nℹ Exit 1: hallazgos conservativos; no es un fallo global.'));
  }

  if (resultado.modo === 'dry-run') {
    console.log(chalk.yellow('\nℹ Modo dry-run: no se movió nada. Use --apply para ejecutar.'));
  }

  const icon = resultado.estado === 'error' ? '❌' : resultado.estado === 'hallazgos' ? '⚠️' : '✅';
  console.log(`${icon} Resultado: ${resultado.estado.toUpperCase()}\n`);
}

export { imprimirJson, imprimirHumano, COMANDO, SCHEMA_VERSION };
