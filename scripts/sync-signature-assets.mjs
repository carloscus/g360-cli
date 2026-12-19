/**
 * sync-signature-assets.mjs
 *
 * Sincroniza los assets de g360-signature desde el repo fuente hacia
 * src/assets/signature/ y (re)escribe manifest.json.
 *
 * Uso:
 *   node scripts/sync-signature-assets.mjs --source <dir-del-repo-g360-signature> [--check]
 *
 * --source  Carpeta del repo g360-signature que contiene index.js,
 *           g360_flet/g360_signature.py y g360_flet/__init__.py.
 * --check   Solo compara sha256 (LF-normalizado) vs manifest.json y reporta.
 *           Sin --check: copia los 3 archivos (LF) a src/assets/signature/
 *           y reescribe manifest.json con la version de package.json del source.
 *
 * Efectos: escribe en src/assets/signature/ (relativo a este script).
 * No publica, no commitea, no lee red.
 */
import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'url';
import crypto from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.join(__dirname, '..', 'src', 'assets', 'signature');
const FILES = ['index.js', 'g360_flet/g360_signature.py', 'g360_flet/__init__.py'];

function lfBytes(file) {
  return Buffer.from(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
}

function sha256Lf(file) {
  return crypto.createHash('sha256').update(lfBytes(file)).digest('hex');
}

function readVersion(source) {
  const pkg = fs.readJsonSync(path.join(source, 'package.json'));
  if (!pkg.version) throw new Error(`package.json del source no tiene version: ${source}`);
  return pkg.version;
}

function parseArgs(argv) {
  const args = { source: null, check: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--source') {
      const next = argv[++i];
      if (next === undefined || next.startsWith('--')) {
        console.error('❌ sync-signature-assets: --source requiere un valor (ruta del repo g360-signature).');
        console.error('   Uso: node scripts/sync-signature-assets.mjs --source <dir-del-repo-g360-signature> [--check]');
        process.exit(1);
      }
      args.source = next;
    } else if (argv[i] === '--check') args.check = true;
  }
  if (!args.source) {
    console.error('❌ sync-signature-assets: faltó --source <dir-del-repo-g360-signature>');
    console.error('   Uso: node scripts/sync-signature-assets.mjs --source <dir-del-repo-g360-signature> [--check]');
    process.exit(1);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const source = path.resolve(args.source);

  // Leer los 3 archivos del source.
  const contents = {};
  for (const rel of FILES) {
    const full = path.join(source, rel);
    if (!fs.existsSync(full)) {
      console.error(`❌ sync-signature-assets: falta en source "${rel}"`);
      process.exit(2);
    }
    contents[rel] = lfBytes(full);
  }

  const version = readVersion(source);

  if (args.check) {
    // Comparar contra el manifest existente.
    const manifestPath = path.join(ASSETS_DIR, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      console.error(`❌ sync-signature-assets: no existe "${manifestPath}" (ejecutá sin --check primero).`);
      process.exit(1);
    }
    const manifest = fs.readJsonSync(manifestPath);
    let ok = true;
    if (manifest.version !== version) {
      console.error(`❌ sync-signature-assets: manifest.version=${manifest.version} != source version=${version}`);
      ok = false;
    }
    for (const rel of FILES) {
      const actualSource = sha256Lf(path.join(source, rel));
      const expected = manifest.files && manifest.files[rel];
      if (actualSource !== expected) {
        console.error(`❌ sync-signature-assets: hash mismatch source "${rel}" vs manifest`);
        ok = false;
      }
      const localPath = path.join(ASSETS_DIR, rel);
      if (fs.existsSync(localPath)) {
        const actualLocal = sha256Lf(localPath);
        if (actualLocal !== expected) {
          console.error(`❌ sync-signature-assets: hash mismatch local vendorizado "${rel}" vs manifest`);
          ok = false;
        }
      }
    }
    if (ok) {
      console.log(`✅ sync-signature-assets: check OK v${version} (${FILES.length} archivos, hashes coinciden)`);
      process.exit(0);
    } else {
      process.exit(1);
    }
  }

  // Default: copiar a src/assets/signature/ (LF) y reescribir manifest.
  fs.ensureDirSync(ASSETS_DIR);
  const filesHashes = {};
  for (const rel of FILES) {
    fs.writeFileSync(path.join(ASSETS_DIR, rel), contents[rel], 'utf8');
    filesHashes[rel] = crypto.createHash('sha256').update(contents[rel]).digest('hex');
  }
  const manifest = {
    name: 'g360-signature',
    version,
    repo: 'https://github.com/carloscus/g360-signature',
    files: filesHashes,
  };
  fs.writeFileSync(path.join(ASSETS_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`✅ sync-signature-assets: sincronizados ${FILES.length} archivos a src/assets/signature/ v${version}`);
}

main().catch((err) => {
  console.error(`❌ sync-signature-assets: ${err.message}`);
  process.exit(1);
});
