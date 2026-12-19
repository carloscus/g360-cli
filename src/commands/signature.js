import chalk from 'chalk';
import fs from 'fs-extra';
import path from 'path';
import inquirer from 'inquirer';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SIGNATURE_ASSETS = path.join(__dirname, '..', 'assets', 'signature');

const VALID_COMMANDS = ['install', 'positions'];

const POSITIONS = {
  'bottom-right': 'position: fixed; bottom: 16px; right: 16px; z-index: 99999;',
  'bottom-left': 'position: fixed; bottom: 16px; left: 16px; z-index: 99999;',
  'bottom-center': 'position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); z-index: 99999;',
  'footer-right': 'position: static; float: right;',
  'footer-left': 'position: static; float: left;',
};

const FLET_POSITIONS = {
  'sidebar': 'En el sidebar como footer',
  'footer': 'En el footer de la pagina',
  'fixed-bottom': 'Fijo abajo a la derecha',
  'header': 'En el header/cabecera',
};

export async function signature(command, options) {
  // Validacion del comando
  if (!VALID_COMMANDS.includes(command)) {
    console.error(chalk.red(`❌ Comando invalido: "${command}"`));
    console.log(chalk.gray('Comandos disponibles:'));
    console.log(chalk.gray('  install   - Instalar g360-signature en un proyecto'));
    console.log(chalk.gray('  positions - Mostrar posiciones disponibles'));
    console.log(chalk.gray('\nEjemplo:'));
    console.log(chalk.gray('  g360 signature install'));
    console.log(chalk.gray('  g360 signature positions'));
    return;
  }

  const {
    path: targetPath = '.',
    force = false,
    mode = 'powered',
    version = null,
    position = 'bottom-right',
    interactive = false,
  } = options;

  if (command === 'install') {
    console.log(chalk.bold.cyan('\n🔖 Instalando g360-signature\n'));

    const targetDir = path.resolve(process.cwd(), targetPath);
    const projectType = detectProjectType(targetDir);

    if (!projectType) {
      console.error(chalk.red('❌ No se detecto un proyecto web o Flet en el directorio actual'));
      console.log(chalk.gray('Proyectos soportados: web (HTML), Flet (Python)'));
      return;
    }

    // Modo interactivo: guiar al usuario con inquirer
    let resolvedPosition = position;
    let resolvedMode = mode;

    if (interactive) {
      const answers = await inquirer.prompt([
        {
          type: 'list',
          name: 'mode',
          message: 'Selecciona el modo de la firma:',
          choices: [
            { name: 'Powered by G360 (recomendado)', value: 'powered' },
            { name: 'Own (G360 by ccusi)', value: 'own' },
          ],
          default: 'powered',
        },
        {
          type: 'list',
          name: 'position',
          message: 'Selecciona la posicion de la firma:',
          choices: projectType === 'flet'
            ? Object.entries(FLET_POSITIONS).map(([key, desc]) => ({ name: `${key}: ${desc}`, value: key }))
            : Object.entries(POSITIONS).map(([key, desc]) => ({ name: `${key}: ${desc}`, value: key })),
          default: 'bottom-right',
        },
      ]);

      resolvedMode = answers.mode;
      resolvedPosition = answers.position;
    }

    if (projectType === 'flet') {
      await installFlet(targetDir, { force, mode: resolvedMode, version, position: resolvedPosition });
    } else if (projectType === 'web') {
      await installWeb(targetDir, { force, mode: resolvedMode, version, position: resolvedPosition });
    }

    console.log(chalk.green('\n✅ g360-signature instalado exitosamente!'));
    showUsageTips(projectType, resolvedPosition);
  }

  if (command === 'positions') {
    showPositions();
  }
}

function detectProjectType(dir) {
  const pyprojectPath = path.join(dir, 'pyproject.toml');
  if (fs.existsSync(pyprojectPath)) {
    const content = fs.readFileSync(pyprojectPath, 'utf8');
    if (content.includes('flet')) return 'flet';
  }
  const mainPy = path.join(dir, 'src', 'main.py');
  if (fs.existsSync(mainPy)) {
    const content = fs.readFileSync(mainPy, 'utf8');
    if (content.includes('flet')) return 'flet';
  }
  const indexHtml = path.join(dir, 'index.html');
  if (fs.existsSync(indexHtml)) return 'web';
  return null;
}

function showPositions() {
  console.log(chalk.bold.cyan('\n📍 Posiciones disponibles para Web:\n'));
  Object.entries(POSITIONS).forEach(([key, value]) => {
    console.log(chalk.white(`  ${key.padEnd(18)} ${chalk.gray(value)}`));
  });

  console.log(chalk.bold.cyan('\n📍 Posiciones disponibles para Flet:\n'));
  Object.entries(FLET_POSITIONS).forEach(([key, value]) => {
    console.log(chalk.white(`  ${key.padEnd(18)} ${chalk.gray(value)}`));
  });

  console.log(chalk.gray('\nEjemplo: g360 signature install --position bottom-left\n'));
}

function showUsageTips(projectType, position) {
  console.log(chalk.bold.cyan('\n💡 Tips de uso:\n'));

  if (projectType === 'web') {
    console.log(chalk.white('  Web Component:'));
    console.log(chalk.gray('    <g360-signature mode="powered"></g360-signature>'));
    console.log(chalk.gray('    <g360-signature mode="own" version="1.0"></g360-signature>\n'));
  } else {
    console.log(chalk.white('  Flet Widget:'));
    console.log(chalk.gray('    from core.components.g360_signature import G360Signature, g360_footer'));
    console.log(chalk.gray('    page.add(g360_footer(version="1.0"))'));
    console.log(chalk.gray('    page.add(G360Signature(mode="own"))\n'));
  }

  console.log(chalk.white('  Cambiar posicion:'));
  console.log(chalk.gray('    g360 signature install --position bottom-left\n'));

  console.log(chalk.white('  Ver todas las posiciones:'));
  console.log(chalk.gray('    g360 signature positions\n'));
}

async function installWeb(targetDir, { force, mode, version, position }) {
  console.log(chalk.gray('Detectado: Proyecto Web'));

  const indexHtmlPath = path.join(targetDir, 'index.html');
  let htmlContent = fs.readFileSync(indexHtmlPath, 'utf8');

  const sigDir = path.join(targetDir, 'g360-signature');
  const localIndexPath = path.join(sigDir, 'index.js');

  // Convencion web: si el proyecto tiene carpeta public/ se instala un unico
  // archivo en public/g360-signature.js (script type=module "/g360-signature.js")
  // sin crear g360-signature/ ni copiar la carpeta flet. Si no hay public/ se
  // mantiene el modo legacy (g360-signature/index.js).
  const publicDir = path.join(targetDir, 'public');
  const hasPublic = fs.existsSync(publicDir) && fs.statSync(publicDir).isDirectory();
  const publicJsPath = path.join(publicDir, 'g360-signature.js');

  // Offline-first / version fijada: copiar el asset local ANTES de resolver el
  // <script src>. Así, en instalacion limpia el HTML queda con la copia local
  // y no con unpkg. unpkg solo se usa como fallback si no existe el local.
  if (force) {
    // Limpieza ACOTADA: solo lo que inserta la CLI (componente, scripts y
    // comentario de firma). No tocar lineas ajenas del HTML del usuario.
    htmlContent = htmlContent.replace(/^[ \t]*<g360-signature\b[^>]*>\s*<\/g360-signature>[ \t]*\r?\n?/gm, '');
    htmlContent = htmlContent.replace(/<script[^>]*unpkg\.com\/g360-signature[^>]*><\/script>/g, '');
    htmlContent = htmlContent.replace(/<script[^>]*g360-signature\/index\.js[^>]*><\/script>/g, '');
    htmlContent = htmlContent.replace(/<script[^>]*\/g360-signature\.js[^>]*><\/script>/g, '');
    htmlContent = htmlContent.replace(/^[ \t]*<!-- Firma Oficial G360 -->[ \t]*\r?\n?/gm, '');
    if (fs.existsSync(sigDir)) fs.removeSync(sigDir);
    if (hasPublic && fs.existsSync(publicJsPath)) fs.removeSync(publicJsPath);
  } else if (htmlContent.includes('g360-signature')) {
    console.log(chalk.yellow('⚠️  g360-signature ya se encuentra instalado'));
    console.log(chalk.gray('Usa --force para reinstalar'));
    return;
  }

  if (hasPublic) {
    // Modo public/: unico archivo local, sin carpeta g360-signature/.
    // Sin --force no sobrescribir si ya existe (simetria con legacy).
    if (!fs.existsSync(publicJsPath)) {
      fs.copySync(path.join(SIGNATURE_ASSETS, 'index.js'), publicJsPath);
      console.log(chalk.gray(`  Archivo copiado a public/g360-signature.js`));
    } else if (!force) {
      console.log(chalk.gray(`  public/g360-signature.js ya existe (usa --force para sobrescribir)`));
    } else {
      fs.copySync(path.join(SIGNATURE_ASSETS, 'index.js'), publicJsPath);
      console.log(chalk.gray(`  Archivo copiado a public/g360-signature.js`));
    }
  } else if (!fs.existsSync(localIndexPath)) {
    fs.copySync(SIGNATURE_ASSETS, sigDir);
    console.log(chalk.gray('  Archivos copiados a g360-signature/'));
  }

  const hasLocalScript = hasPublic
    ? fs.existsSync(publicJsPath)
    : fs.existsSync(localIndexPath);
  const scriptSrc = hasLocalScript
    ? hasPublic
      ? '    <script type="module" src="/g360-signature.js"></script>'
      : '    <script src="g360-signature/index.js"></script>'
    : '    <script src="https://unpkg.com/g360-signature@latest/index.js"></script>';

  const versionAttr = version ? ` version="${version}"` : '';
  const positionStyle = POSITIONS[position] || POSITIONS['bottom-right'];

  const signatureComponent = `
    <!-- Firma Oficial G360 -->
    <g360-signature mode="${mode}"${versionAttr} style="${positionStyle}"></g360-signature>
`;

  if (!htmlContent.includes('g360-signature/index.js')
    && !htmlContent.includes('unpkg.com/g360-signature')
    && !htmlContent.includes('/g360-signature.js')) {
    htmlContent = htmlContent.replace('</body>', `${scriptSrc}\n  </body>`);
  }
  if (!htmlContent.includes('<g360-signature')) {
    htmlContent = htmlContent.replace('</body>', `${signatureComponent}\n  </body>`);
  }

  fs.writeFileSync(indexHtmlPath, htmlContent, 'utf8');
  console.log(chalk.gray('  index.html actualizado'));
}

async function installFlet(targetDir, { force, mode, version, position }) {
  console.log(chalk.gray('Detectado: Proyecto Flet'));

  const fletDestDir = path.join(targetDir, 'src', 'core', 'components');
  if (!fs.existsSync(fletDestDir)) {
    fs.mkdirSync(fletDestDir, { recursive: true });
  }

  const widgetDest = path.join(fletDestDir, 'g360_signature.py');

  if (fs.existsSync(widgetDest) && !force) {
    console.log(chalk.yellow('⚠️  g360-signature ya se encuentra instalado'));
    console.log(chalk.gray('Usa --force para reinstalar'));
    return;
  }

  const widgetSrc = path.join(SIGNATURE_ASSETS, 'g360_flet', 'g360_signature.py');
  fs.copySync(widgetSrc, widgetDest);
  console.log(chalk.gray('  Widget copiado a src/core/components/g360_signature.py'));

  const initPath = path.join(fletDestDir, '__init__.py');
  if (!fs.existsSync(initPath)) {
    fs.writeFileSync(initPath, '', 'utf8');
  }

  // Insertar en main.py
  const mainPyPath = path.join(targetDir, 'src', 'main.py');
  if (fs.existsSync(mainPyPath)) {
    let mainContent = fs.readFileSync(mainPyPath, 'utf8');

    const importLine = 'from core.components.g360_signature import G360Signature, g360_footer';
    // versionAttr lleva coma inicial para G360Signature(mode=..., version="X").
    const versionAttr = version ? `, version="${version}"` : '';
    // g360FooterVersion es un kwarg valido para g360_footer(version="X") sin coma inicial.
    const g360FooterVersion = version ? `version="${version}"` : '';

    if (!mainContent.includes('from core.components.g360_signature')) {
      // Intentar agregar import despues de otros imports de core
      const importRegex = /(from\s+core\.\w+.*\n)/;
      if (importRegex.test(mainContent)) {
        mainContent = mainContent.replace(importRegex, `$1${importLine}\n`);
      } else {
        // Si no hay imports de core, agregar despues del ultimo import
        const lastImport = mainContent.lastIndexOf('import ');
        if (lastImport !== -1) {
          const endOfLine = mainContent.indexOf('\n', lastImport);
          if (endOfLine !== -1) {
            mainContent = mainContent.slice(0, endOfLine + 1) + importLine + '\n' + mainContent.slice(endOfLine + 1);
          } else {
            mainContent = mainContent + '\n' + importLine + '\n';
          }
        } else {
          // Si no hay imports, agregar al inicio
          mainContent = importLine + '\n\n' + mainContent;
        }
      }
    }

    // Guardia de USO real (con parentesis), no de mera importacion.
    // El import trae ambos nombres, por lo que incluir('G360Signature') da
    // false siempre tras agregarlo. Detectar llamadas reales: g360_footer(
    // o G360Signature(. El import no tiene parentesis, así que no matchea.
    const tieneUso = /g360_footer\s*\(|G360Signature\s*\(/.test(mainContent);

    if (!tieneUso) {
      // Generar el bloque con indentacion parametrizada (4 espacios por defecto).
      const genFooterCode = (indent = '    ') => {
        const c = `${indent}# Firma G360`;
        switch (position) {
          case 'sidebar':
            return `${c}\n${indent}sidebar.controls.append(g360_footer(${g360FooterVersion}))\n`;
          case 'header':
            return `${c}\n${indent}header.controls.append(G360Signature(mode="${mode}"${versionAttr}))\n`;
          case 'fixed-bottom':
            return `${c}\n${indent}page.overlay.append(G360Signature(mode="${mode}"${versionAttr}))\n`;
          default: // footer
            return `${c}\n${indent}page.add(g360_footer(${g360FooterVersion}))\n`;
        }
      };

      let insertado = false;

      // Ancla segura: page.add(...) (regex evita falso match con page.address etc.).
      // /g avanza lastIndex hasta null; sin /g, exec() devuelve SIEMPRE el
      // mismo match y el while nunca termina (loop infinito). No se usa
      // .test() antes: si no hay match, exec() devuelve null al instante.
      const pageAddRegex = /page\.add\s*\(/g;
      let lastMatch = null;
      let m;
      while ((m = pageAddRegex.exec(mainContent)) !== null) lastMatch = m;
      if (lastMatch) {
        const endOfLine = mainContent.indexOf('\n', lastMatch.index);
        const insertPos = endOfLine !== -1 ? endOfLine + 1 : mainContent.length;
        mainContent = mainContent.slice(0, insertPos) + genFooterCode() + mainContent.slice(insertPos);
        insertado = true;
      }

      // Si no hay page.add, insertar al final del cuerpo de un `def ...(page...)`.
      if (!insertado) {
        const defPageRegex = /^\s*def\s+\w+\s*\(\s*[^)]*\bpage\b[^)]*\)\s*:/m;
        const defMatch = defPageRegex.exec(mainContent);
        if (defMatch) {
          const defEnd = defMatch.index + defMatch[0].length;
          const lineaDefEnd = mainContent.indexOf('\n', defEnd);
          const restoStart = lineaDefEnd !== -1 ? lineaDefEnd + 1 : mainContent.length;
          const resto = mainContent.slice(restoStart);

          // Indentacion del cuerpo: primera linea no vacia tras el def.
          const lineasResto = resto.split('\n');
          let bodyIndent = '    ';
          for (const line of lineasResto) {
            if (line.trim() === '') continue;
            const m = /^(\s*)\S/.exec(line);
            if (m) bodyIndent = m[1];
            break;
          }

          // Ultima linea consecutiva del cuerpo (indent >= bodyIndent) antes del dedent.
          let insertAbs = restoStart;
          for (const line of lineasResto) {
            if (line.trim() === '') { insertAbs += line.length + 1; continue; }
            const m = /^(\s*)\S/.exec(line);
            const ind = m ? m[1] : '';
            if (ind.length < bodyIndent.length) break;
            insertAbs += line.length + 1;
          }

          mainContent = mainContent.slice(0, insertAbs) + genFooterCode(bodyIndent) + mainContent.slice(insertAbs);
          insertado = true;
        }
      }

      if (!insertado) {
        console.log(chalk.yellow('  No se pudo insertar el widget automaticamente; agrega la llamada manualmente (g360_footer / G360Signature)'));
      }
    }

    fs.writeFileSync(mainPyPath, mainContent, 'utf8');
    console.log(chalk.gray('  main.py actualizado'));
  }
}
