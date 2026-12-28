/**
 * @file scripts/generate-contracts-ecosystem-goldens.js
 * @description Genera goldens (payloads de éxito) de `g360 contracts check --ecosystem --json`
 * sobre fixtures mkdtemp, para capturar el comportamiento byte-a-byte de la CLI actual
 * (rama fda8b28, ANTES del refactor de checkEcosystem).
 *
 * Uso: node scripts/generate-contracts-ecosystem-goldens.js [directorio-salida]
 *  (default: src/lib/__fixtures__/contracts-ecosystem-goldens/)
 *
 * Requisitos: correr antes de refactorizar checkEcosystem en src/commands/contracts.js.
 * Solo guarda payloads de éxito (exitCode 0), sin rutas absolutas (portables).
 */

import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import crypto from 'crypto';

const CLI = path.resolve(process.cwd(), 'src', 'cli.js');
const OUT_DIR = process.argv[2] || path.resolve('src/lib/__fixtures__/contracts-ecosystem-goldens');

const ALIAS_INDEX = {
  schemaVersion: '1.0.0',
  contractVersion: '1.2.0',
  fields: [
    { canonical: 'ID', aliases: ['id'], type: 'string', required: true },
    { canonical: 'MONTO', aliases: [], type: 'number', required: false },
  ],
};

const ARTEFACT_OK = { metadata: { contract_version: '1.2.0' }, items: [{ id: 'A-1', monto: 100 }] };

function sha(c) {
  return crypto.createHash('sha256').update(c, 'utf8').digest('hex');
}

function producerContract(overrides = {}) {
  return {
    schemaVersion: '1.1.0',
    id: 'ventas-row',
    version: '1.2.0',
    title: 'Venta',
    kind: 'json',
    producers: ['g360-ventas-db'],
    fields: {
      id: { pointer: '/id', required: true },
      monto: { pointer: '/monto', required: false },
    },
    producerRef: {
      repo: 'g360-ventas-db',
      path: 'data/artefacto.json',
      script: 'scripts/generar.js',
      contractVersionPointer: '/metadata/contract_version',
      aliasIndex: { path: 'data/alias-index.json', sha256: sha(JSON.stringify(ALIAS_INDEX)) },
    },
    artifactRef: {
      path: 'data/artefacto.json',
      sha256: sha(JSON.stringify(ARTEFACT_OK)),
      itemsPointer: '/items',
    },
    consumers: [
      {
        repo: 'g360-ventas-reportes',
        expectsVersion: '1.2.0',
        bindings: { id: { kind: 'json-pointer', path: '/id', expectedAbsent: false } },
        joinKey: { field: 'id', producerPath: '/id', consumerPath: '/id' },
      },
    ],
    ...overrides,
  };
}

async function main() {
  await fs.remove(OUT_DIR);
  await fs.mkdirp(OUT_DIR);

  const V100_OK = {
    schemaVersion: '1.0.0',
    id: 'ventas-row',
    version: '5.0.0',
    title: 'Venta',
    kind: 'json',
    schema: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
    samples: ['ventas-row.sample.json'],
    producers: ['g360-ventas-db'],
    consumers: [],
    dataVersionPointer: '/metadata/contract_version',
    status: 'active',
  };
  const SAMPLE_OK = { id: 'v1', metadata: { contract_version: '5.0.0' } };

  const cases = [
    {
      name: 'eco-exit0-ok',
      repos: {
        'g360-ventas-db': {
          'contracts/ventas-row.json': V100_OK,
          'ventas-row.sample.json': SAMPLE_OK,
        },
        'g360-ventas-reportes': {
          'reporte.js': 'const ID = 1; const monto = 100;\n',
        },
      },
    },
    {
      name: 'eco-no-contracts',
      repos: {
        'g360-ventas-reportes': {
          'reporte.js': 'const ID = 1;\n',
        },
      },
    },
  ];

  const written = [];
  for (const c of cases) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g360-golden-'));
    const projects = path.join(root, 'projects');
    fs.mkdirpSync(projects);
    // usage-index para el consumidor (fresh, generado con el contrato del producer)
    const consumerDir = path.join(projects, 'g360-ventas-reportes');
    if (fs.existsSync(consumerDir)) {
      const { generateUsageIndex } = await import('../src/lib/field-contracts.js');
      const contract = producerContract();
      const { resolveAliasIndex } = await import('../src/lib/field-contracts.js');
      let cc = contract;
      const aiRef = cc.producerRef.aliasIndex;
      const resolved = await resolveAliasIndex(path.join(projects, 'g360-ventas-db'), aiRef, fs);
      if (resolved.ok) cc = { ...cc, aliasIndexData: resolved.aliasIndex };
      const { index } = await generateUsageIndex(consumerDir, [cc], { fs });
      fs.mkdirpSync(path.join(consumerDir, 'contracts'));
      fs.writeFileSync(path.join(consumerDir, 'contracts', 'usage-index.json'), JSON.stringify(index, null, 2) + '\n', 'utf8');
    }
    for (const [repoName, files] of Object.entries(c.repos)) {
      const repoDir = path.join(projects, repoName);
      for (const [rel, content] of Object.entries(files)) {
        const full = path.join(repoDir, rel);
        fs.mkdirpSync(path.dirname(full));
        fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content), 'utf8');
      }
    }

    // Ejecutar CLI actual con cwd = root (ecosystem = ".")
    let stdout;
    try {
      stdout = execFileSync(process.execPath, [CLI, 'contracts', 'check', '.', '--ecosystem', root, '--json'], {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: root,
      });
    } catch (err) {
      // Si falló el spawn, intentar capturar stdout de todas formas
      stdout = err.stdout || '';
    }

    let payload;
    try {
      payload = JSON.parse(stdout);
    } catch {
      // No es JSON válido: no es un golden de éxito; saltar
      fs.removeSync(root);
      continue;
    }

    // Solo guardar si es éxito (exitCode 0) y no tiene rutas absolutas ni de máquina (portable).
    // Detecta rutas absolutas Windows (C:\...) y rutas absolutas Unix dentro de JSON ("\/...).
    const absRe = /[A-Za-z]:[\\/]|"\//;
    if (payload.exitCode === 0 && !absRe.test(stdout)) {
      const outPath = path.join(OUT_DIR, `${c.name}.json`);
      await fs.writeFile(outPath, stdout, 'utf8');
      written.push({ name: c.name, exitCode: payload.exitCode, contracts: payload.contracts.length, findings: payload.findings.length, out: outPath });
    }

    fs.removeSync(root);
  }

  console.log(`Goldens escritos: ${written.length}`);
  for (const w of written) {
    console.log(`  ${w.name}: exitCode=${w.exitCode} contratos=${w.contracts} hallazgos=${w.findings} -> ${w.out}`);
  }
}

main().catch((err) => {
  console.error('ERROR generando goldens:', err);
  process.exit(1);
});
