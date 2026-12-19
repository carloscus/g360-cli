/**
 * @file g360-ui.spec.ts
 * @description Spec de Playwright para `g360 ui check` (adaptador web).
 * Lee G360_UI_MANIFEST (.g360/ui-states.json) y G360_UI_SHOTS_DIR, y por cada
 * combinacion state x theme x viewport del manifiesto: setea el viewport,
 * emula el tema (colorScheme) y reducedMotion, navega a baseURL + ruta + estado
 * por query string, espera el stateSelector si lo declara el manifiesto y
 * captura un screenshot con el mismo nombre de shot que ui-check.js
 * (estado--tema--viewport.png).
 *
 * Este archivo se copia al proyecto consumidor con `g360 ui init` (adaptador
 * web). No se ejecuta en los tests de g360-cli; solo se valida su contenido.
 * Solo depende de @playwright/test (ya declarado en el repo).
 */

import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const MANIFEST_ENV = 'G360_UI_MANIFEST';
const SHOTS_DIR_ENV = 'G360_UI_SHOTS_DIR';

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Configurá G360_UI_MANIFEST y G360_UI_SHOTS_DIR antes de correr este spec.`);
  }
  return value;
}

function readManifest() {
  const manifestPath = requireEnv(MANIFEST_ENV);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (!manifest || !Array.isArray(manifest.states) || !manifest.themes) {
    throw new Error(`Manifiesto ui-states invalido en ${manifestPath}: se esperan themes[] y states[].`);
  }
  return manifest;
}

function buildUrl(baseURL: string, route: string | undefined, state: string): string {
  const base = baseURL ?? '';
  const pathPart = route ?? '/';
  const separator = pathPart.includes('?') ? '&' : '?';
  return `${base}${pathPart}${separator}state=${encodeURIComponent(state)}`;
}

function shotFileName(state: string, theme: string, viewport: string): string {
  const sanitize = (v: string) => String(v).toLowerCase().replace(/[^a-z0-9._-]/g, '-');
  return `${sanitize(state)}--${sanitize(theme)}--${sanitize(viewport)}.png`;
}

const manifest = readManifest();
const shotsDir = requireEnv(SHOTS_DIR_ENV);

for (const theme of manifest.themes) {
  for (const state of manifest.states) {
    for (const viewport of ['desktop', 'mobile']) {
      const viewportSize =
        manifest.viewports?.[viewport] ?? (viewport === 'desktop' ? { width: 1440, height: 900 } : { width: 390, height: 844 });
      const fileName = shotFileName(state.name, theme, viewport);
      const shotPath = `${shotsDir}/${fileName}`;

      test(`captura ${state.name} / ${theme} / ${viewport} -> ${fileName}`, async ({ page, baseURL }) => {
        // Viewport determinista (deviceScaleFactor 1 se setea en playwright.config del repo).
        await page.setViewportSize(viewportSize);

        // Tema oscuro/claro y movimiento reducido para capturas deterministas.
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });

        const url = buildUrl(baseURL ?? process.env.G360_UI_BASE_URL ?? 'http://localhost:5173', state.route, state.name);
        await page.goto(url, { waitUntil: 'domcontentloaded' });

        // Espera al selector de estado si el manifiesto lo declara; si no, espera a que haya contenido.
        if (state.stateSelector) {
          await page.waitForSelector(state.stateSelector, { state: 'visible', timeout: 10000 });
        } else {
          await page.waitForLoadState('networkidle');
        }

        // Screenshot con el mismo nombre que espera ui-check.js (estado--tema--viewport.png).
        await page.screenshot({ path: shotPath, fullPage: true });
      });
    }
  }
}

// Test de estructura: valida que el spec se cargue sin errores de entorno.
// Se ejecuta siempre como sanity check del entorno de captura.
test('entorno de captura configurado (G360_UI_MANIFEST y G360_UI_SHOTS_DIR)', () => {
  expect(process.env[MANIFEST_ENV]).toBeDefined();
  expect(process.env[SHOTS_DIR_ENV]).toBeDefined();
  expect(manifest.states.length).toBeGreaterThan(0);
  expect(manifest.themes.length).toBeGreaterThan(0);
});
