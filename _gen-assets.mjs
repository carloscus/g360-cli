import { resolveTokens, renderCss, renderRust } from './src/lib/token-generator.js';
import fs from 'fs';
import path from 'path';

const outDir = path.join(process.cwd(), '_gen');
const css = renderCss(resolveTokens({ skill: 'react-web', accentFamily: 'emerald' }));
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'g360-tokens.css'), css, 'utf8');

const rust = renderRust(resolveTokens({ skill: 'corporativo-g360', accentFamily: 'emerald' }));
fs.writeFileSync(path.join(outDir, 'theme.rs'), rust, 'utf8');

console.log('=== CSS (react-web) ===');
console.log(css);
console.log('=== RUST (corporativo-g360) ===');
console.log(rust);
