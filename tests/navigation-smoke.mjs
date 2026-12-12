import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');

export const REQUIRED_SPA_ROUTES = [
  '/',
  '/login',
  '/signup',
  '/patient',
  '/consultations',
  '/pharmacies',
  '/hospitals',
  '/hospital-dashboard',
  '/doctor',
  '/doctor-consultations',
  '/pharmacy-dashboard',
  '/admin',
];

export const FORBIDDEN_CLIENT_PATTERNS = [
  { name: 'VITE_GEMINI_API_KEY', regex: /VITE_GEMINI_API_KEY/ },
  { name: 'generativelanguage.googleapis.com', regex: /generativelanguage\.googleapis\.com/i },
  { name: 'onrender.com', regex: /onrender\.com/i },
];

export function walkFiles(dirPath, extensions = null) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.venv') continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, extensions));
    } else if (!extensions || extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

export function extractDefinedRoutes(appSource) {
  const routes = new Set();
  const routeRegex = /<Route\b[^>]*\bpath\s*=\s*["']([^"']+)["']/g;
  let match;
  while ((match = routeRegex.exec(appSource)) !== null) {
    routes.add(match[1]);
  }
  return routes;
}

export function matchesRoutePattern(targetPath, definedRoutes) {
  const cleanTarget = targetPath.split('?')[0].split('#')[0];
  if (definedRoutes.has(cleanTarget)) return true;
  for (const route of definedRoutes) {
    if (route === '*') continue;
    if (!route.includes(':')) continue;
    const regexStr = '^' + route.replace(/:[^/]+/g, '[^/]+') + '$';
    if (new RegExp(regexStr).test(cleanTarget)) return true;
  }
  return false;
}

export function verifyStaticRoutesAndLinks(rootDir = DEFAULT_ROOT_DIR) {
  const appPath = path.join(rootDir, 'frontend', 'src', 'App.jsx');
  assert.ok(fs.existsSync(appPath), `Missing ${appPath}`);
  const appSource = fs.readFileSync(appPath, 'utf8');
  const definedRoutes = extractDefinedRoutes(appSource);

  for (const requiredRoute of REQUIRED_SPA_ROUTES) {
    assert.ok(
      definedRoutes.has(requiredRoute),
      `App.jsx missing required route: ${requiredRoute}. Defined routes: ${[...definedRoutes].join(', ')}`
    );
  }
  assert.ok(
    definedRoutes.has('/video-room/:roomId'),
    'App.jsx missing /video-room/:roomId route'
  );
  assert.ok(
    definedRoutes.has('*'),
    'App.jsx missing catch-all "*" fallback route for unknown URLs'
  );

  // Verify Navigation.jsx references core role routes
  const navPath = path.join(rootDir, 'frontend', 'src', 'components', 'Navigation.jsx');
  assert.ok(fs.existsSync(navPath), `Missing ${navPath}`);
  const navSource = fs.readFileSync(navPath, 'utf8');
  for (const navRoute of [
    '/',
    '/patient',
    '/consultations',
    '/pharmacies',
    '/hospitals',
    '/hospital-dashboard',
    '/doctor-consultations',
    '/pharmacy-dashboard',
    '/admin',
    '/login',
    '/signup',
  ]) {
    assert.ok(
      navSource.includes(`"${navRoute}"`) || navSource.includes(`'${navRoute}'`),
      `Navigation.jsx missing navigation link for ${navRoute}`
    );
  }

  // Scan all JSX files for dead static internal links
  const jsxFiles = walkFiles(path.join(rootDir, 'frontend', 'src'), ['.jsx', '.tsx', '.js', '.ts']);
  const deadLinks = [];
  const linkPattern = /(?:<Link\b[^>]*\bto\s*=\s*["']([^"']+)["']|\bnavigate\(\s*["']([^"']+)["']\s*\))/g;

  for (const file of jsxFiles) {
    const content = fs.readFileSync(file, 'utf8');
    let m;
    while ((m = linkPattern.exec(content)) !== null) {
      const target = m[1] || m[2];
      if (!target || !target.startsWith('/')) continue;
      if (target.startsWith('/api') || target.startsWith('/uploads')) continue;
      if (!matchesRoutePattern(target, definedRoutes)) {
        deadLinks.push({
          file: path.relative(rootDir, file),
          target,
        });
      }
    }
  }

  assert.equal(
    deadLinks.length,
    0,
    `Dead internal route references found in frontend/src: ${JSON.stringify(deadLinks)}`
  );

  return { definedRoutes: [...definedRoutes], scannedFiles: jsxFiles.length };
}

export function verifyDistBuild(rootDir = DEFAULT_ROOT_DIR) {
  const distDir = path.join(rootDir, 'frontend', 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');
  assert.ok(fs.existsSync(indexHtmlPath), `Missing production build artifact: ${indexHtmlPath}`);

  const html = fs.readFileSync(indexHtmlPath, 'utf8');
  assert.ok(html.includes('<div id="root"'), 'frontend/dist/index.html missing #root mount element');
  assert.match(html, /\/assets\/[^"']+\.js/, 'frontend/dist/index.html missing built JS asset reference');

  const assetFiles = walkFiles(path.join(distDir, 'assets'), ['.js', '.css', '.html']);
  assert.ok(assetFiles.length > 0, 'frontend/dist/assets/ has no built assets');

  const matches = [];
  for (const file of [indexHtmlPath, ...assetFiles]) {
    const content = fs.readFileSync(file, 'utf8');
    for (const pattern of FORBIDDEN_CLIENT_PATTERNS) {
      if (pattern.regex.test(content)) {
        matches.push({ file: path.relative(rootDir, file), pattern: pattern.name });
      }
    }
  }
  assert.equal(
    matches.length,
    0,
    `Forbidden secret/URL pattern found in frontend/dist: ${JSON.stringify(matches)}`
  );

  return { assetCount: assetFiles.length };
}

export async function resolveLiveFrontendUrl(explicitUrl = process.env.FRONTEND_URL) {
  const candidates = explicitUrl
    ? [explicitUrl.replace(/\/+$/, '')]
    : ['http://127.0.0.1:4173', 'http://127.0.0.1:5173'];

  for (const base of candidates) {
    try {
      const res = await fetch(`${base}/`, { signal: AbortSignal.timeout(4000) });
      if (res.ok) return base;
    } catch {
      // try next candidate
    }
  }
  return null;
}

export async function verifyLiveFrontend(frontendUrl, backendUrl = null) {
  assert.ok(frontendUrl, 'No live frontend server URL provided or reachable');

  const routeResults = [];
  let indexHtml = '';

  for (const route of REQUIRED_SPA_ROUTES) {
    const res = await fetch(`${frontendUrl}${route}`, {
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(res.status, 200, `SPA route ${route} returned HTTP ${res.status}`);
    const contentType = res.headers.get('content-type') || '';
    assert.match(contentType, /text\/html/i, `SPA route ${route} did not return HTML (${contentType})`);
    const body = await res.text();
    assert.ok(
      body.includes('<div id="root"'),
      `SPA route ${route} response missing <div id="root">`
    );
    if (route === '/') indexHtml = body;
    routeResults.push({ route, status: res.status });
  }

  // Extract static assets referenced in index.html + logo
  const assetRefs = new Set(['/nabha_logo.png']);
  const attrRegex = /(?:src|href)=["'](\/[^"']+\.(?:js|css|png|svg|ico|webp))["']/g;
  let match;
  while ((match = attrRegex.exec(indexHtml)) !== null) {
    assetRefs.add(match[1]);
  }

  const assetResults = [];
  for (const assetPath of assetRefs) {
    const res = await fetch(`${frontendUrl}${assetPath}`, {
      signal: AbortSignal.timeout(8000),
    });
    assert.equal(res.status, 200, `Static asset ${assetPath} returned HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    assert.ok(buf.byteLength > 0, `Static asset ${assetPath} returned empty body`);
    assetResults.push({ assetPath, bytes: buf.byteLength });
  }

  // Verify frontend -> backend proxy if backendUrl or proxy is active
  if (backendUrl) {
    const proxyRes = await fetch(`${frontendUrl}/api/health`, {
      signal: AbortSignal.timeout(5000),
    }).catch(() => null);
    if (proxyRes) {
      assert.ok(
        proxyRes.status === 200 || proxyRes.status === 304,
        `Frontend /api/health proxy returned unexpected HTTP ${proxyRes.status}`
      );
    }
  }

  return { routesChecked: routeResults.length, assetsChecked: assetResults.length };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  describe('AC7: Frontend Navigation & Route Smoke Checks', () => {
    it('defines all required SPA routes, role navigation links, and zero dead internal links', () => {
      const result = verifyStaticRoutesAndLinks(DEFAULT_ROOT_DIR);
      assert.ok(result.scannedFiles > 0);
    });

    it('has a clean production build in frontend/dist without forbidden keys or URLs', () => {
      const result = verifyDistBuild(DEFAULT_ROOT_DIR);
      assert.ok(result.assetCount > 0);
    });

    it('serves all SPA routes and static assets cleanly over HTTP (Vite preview/dev)', async () => {
      const frontendUrl = await resolveLiveFrontendUrl();
      assert.ok(
        frontendUrl,
        'Live frontend server not reachable at FRONTEND_URL, http://127.0.0.1:4173, or http://127.0.0.1:5173. Start `npm run preview` or `npm run dev` in frontend/ first.'
      );
      const result = await verifyLiveFrontend(
        frontendUrl,
        process.env.BACKEND_URL || 'http://127.0.0.1:5000'
      );
      assert.equal(result.routesChecked, REQUIRED_SPA_ROUTES.length);
    });
  });
}
