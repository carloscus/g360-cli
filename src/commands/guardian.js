import chalk from 'chalk';
import {
  buildWriteGate,
  buildContextManifest,
  GATE_MODE,
  APLICADO_POR,
} from '../lib/guardian.js';
import { guardarWriteGate } from '../lib/guardian-sidecar.js';

/**
 * Comando `g360 guardian`. Evalúa y registra el write-gate del agente
 * guardian (auditor de contexto). Read-only: no modifica el filesystem
 * salvo validación de rutas.
 *
 * Fase D: CLI lazy-load, --mode informativo|bloqueante, --json.
 * Exit codes: default 0; --mode bloqueante => 1. audit => 0 siempre.
 * @param {Object} options
 * @param {string} [options.mode='informativo'] - 'informativo' | 'bloqueante'
 * @param {boolean} [options.json=false] - Salida JSON
 * @param {boolean} [options.context=false] - Incluir context_manifest
 * @param {string} [options.aprobadoPor] - Quién aprobó (requerido para write-gate)
 * @param {boolean} [options.aplicado=false] - ¿Se aplicó la regla?
 * @param {string} [options.artefactoDestino] - Ruta del artefacto destino
 * @param {string} [options.destinoRaiz] - Raíz para validar contención
 * @param {string} [options.aprobadoEn] - Timestamp ISO inyectable
 * @param {string} [options.generadoEn] - Timestamp inyectable
 * @returns {number} Código de salida
 */
export async function guardian(options = {}) {
  const mode = options.mode || GATE_MODE.INFORMATIVO;
  const json = options.json === true;
  const context = options.context === true;

  const writeGate = buildWriteGate({
    aplicado: options.aplicado === true,
    aprobadoPor: options.aprobadoPor,
    aprobadoEn: options.aprobadoEn,
    generadoEn: options.generadoEn,
    artefactoDestino: options.artefactoDestino,
    destinoRaiz: options.destinoRaiz,
  });

  // Fase C: cuando --aplicado se pasa, persiste el write-gate en el sidecar
  // .g360/guardian/writes.json del filesystem real. --aprobado-por es
  // requerido (buildWriteGate lanza si falta).
  if (options.aplicado === true) {
    const raiz = options.destinoRaiz || process.cwd();
    await guardarWriteGate({ gate: writeGate, raiz });
  }

  const output = {
    mode,
    gate: writeGate,
  };

  if (context) {
    Object.assign(output, buildContextManifest({ generadoEn: options.generadoEn }));
  }

  if (json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(chalk.bold.cyan('\n🛡️  G360 Guardian — Write Gate\n'));
    console.log(chalk.gray(`  Modo: ${mode}`));
    console.log(chalk.gray(`  Aplicado por: ${writeGate.aplicado_por}`));
    console.log(chalk.gray(`  Aprobado por: ${writeGate.aprobado_por}`));
    console.log(chalk.gray(`  Aprobado en: ${writeGate.aprobado_en}`));
    console.log(chalk.gray(`  Aplicado: ${writeGate.aplicado}`));
    console.log(chalk.gray(`  Detectado: ${writeGate.detectado}`));
    if (writeGate.artefacto_destino) {
      console.log(chalk.gray(`  Artefacto destino: ${writeGate.artefacto_destino}`));
    }
    if (writeGate.destino_raiz) {
      console.log(chalk.gray(`  Destino raíz: ${writeGate.destino_raiz}`));
    }
    console.log(chalk.gray(`  Generado en: ${writeGate.generado_en}\n`));
    if (context) {
      console.log(chalk.bold.cyan('📄 Context manifest\n'));
      console.log(JSON.stringify(output.context_manifest, null, 2));
    }
  }

  // Fase D: exit codes. Default 0; bloqueante => 1.
  return mode === GATE_MODE.BLOQUEANTE ? 1 : 0;
}
