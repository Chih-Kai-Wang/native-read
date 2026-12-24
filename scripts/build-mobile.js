#!/usr/bin/env node
/**
 * NativeRead Mobile & Multi-Platform Build Script
 * The release version is read from manifest.json (single source of truth).
 * Generates:
 *  1. docs/vendor/pdfjs/* & docs/icons/* & docs/.nojekyll
 *  2. docs/nativeread.user.js (Universal iOS Safari / Android / Desktop Userscript)
 *  3. docs/nativeread-android-extension.zip (Android Chromium Extension Package)
 *  4. docs/nativeread.meta.js (Userscript update-check header) & docs/version.json
 *  5. Syncs the version into docs/sw.js CACHE_NAME and the docs/index.html badge
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const DOCS_DIR = path.join(ROOT, 'docs');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyDirectory(srcDir, destDir) {
  ensureDir(destDir);
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirectory(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function readUtf8(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

const PAGES_BASE = 'https://chih-kai-wang.github.io/native-read/';
const USERSCRIPT_URL = PAGES_BASE + 'nativeread.user.js';
const USERSCRIPT_META_URL = PAGES_BASE + 'nativeread.meta.js';

function readReleaseVersion() {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const version = typeof manifest.version === 'string' ? manifest.version.trim() : '';
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(
      `Invalid release version "${manifest.version}" in ${manifestPath}: expected MAJOR.MINOR.PATCH (digits only)`
    );
  }
  return version;
}

function buildUserscriptHeader(version) {
  return [
    '// ==UserScript==',
    '// @name         NativeRead — 原版美感 AI 網頁翻譯 (Mobile & Desktop)',
    '// @namespace    https://chih-kai-wang.github.io/native-read/',
    `// @version      ${version}`,
    '// @description  保留原網站 Serif / Sans 排版氣質的 AI 串流網頁與程式碼註解翻譯器（支援 iOS Safari Stay / Userscripts 與 Android Tampermonkey / 狐猴 / Kiwi）',
    '// @author       Chih-Kai Wang',
    '// @homepageURL  https://github.com/Chih-Kai-Wang/native-read',
    '// @supportURL   https://github.com/Chih-Kai-Wang/native-read/issues',
    `// @updateURL    ${USERSCRIPT_META_URL}`,
    `// @downloadURL  ${USERSCRIPT_URL}`,
    '// @match        *://*/*',
    '// @grant        GM_getValue',
    '// @grant        GM_setValue',
    '// @grant        GM.getValue',
    '// @grant        GM.setValue',
    '// @grant        GM_xmlhttpRequest',
    '// @grant        GM.xmlHttpRequest',
    '// @grant        unsafeWindow',
    '// @connect      *',
    '// @run-at       document-idle',
    '// ==/UserScript=='
  ].join('\n');
}

function writeUserscriptMeta(header) {
  const metaPath = path.join(DOCS_DIR, 'nativeread.meta.js');
  const content = `${header}\n`;
  fs.writeFileSync(metaPath, content, 'utf8');
  console.log(`[build-mobile] Generated ${metaPath} (${Buffer.byteLength(content)} bytes)`);
}

function syncPwaVersion(version) {
  const swPath = path.join(DOCS_DIR, 'sw.js');
  const swOrig = fs.readFileSync(swPath, 'utf8');
  const swRe = /^const CACHE_NAME = '[^']*';$/m;
  if (!swRe.test(swOrig)) {
    throw new Error(`Could not find CACHE_NAME declaration in ${swPath}`);
  }
  const swNext = swOrig.replace(swRe, `const CACHE_NAME = 'nativeread-pwa-v${version}';`);
  if (swNext !== swOrig) {
    fs.writeFileSync(swPath, swNext, 'utf8');
    console.log(`[build-mobile] Updated ${swPath} -> nativeread-pwa-v${version}`);
  }

  const indexPath = path.join(DOCS_DIR, 'index.html');
  const indexOrig = fs.readFileSync(indexPath, 'utf8');
  const brandRe = /(<span id="appVersion">)[^<]*(<\/span>)/;
  if (!brandRe.test(indexOrig)) {
    throw new Error(`Could not find <span id="appVersion">...</span> in ${indexPath}`);
  }
  const indexNext = indexOrig.replace(brandRe, `$1NativeRead v${version}$2`);
  if (indexNext !== indexOrig) {
    fs.writeFileSync(indexPath, indexNext, 'utf8');
    console.log(`[build-mobile] Updated ${indexPath} -> v${version}`);
  }
}

function writeVersionJson(version) {
  const versionPath = path.join(DOCS_DIR, 'version.json');
  const payload = {
    version,
    userscript: USERSCRIPT_URL,
    androidZip: PAGES_BASE + 'nativeread-android-extension.zip',
    pwa: PAGES_BASE
  };
  const content = `${JSON.stringify(payload, null, 2)}\n`;
  fs.writeFileSync(versionPath, content, 'utf8');
  console.log(`[build-mobile] Generated ${versionPath} (${Buffer.byteLength(content)} bytes)`);
}

function buildUserscript(version) {
  const configJs = readUtf8('shared/config.js');
  const siteAnalyzerJs = readUtf8('content/site-analyzer.js');
  const codeOverlayJs = readUtf8('content/code-overlay.js');
  const rendererJs = readUtf8('content/renderer.js');
  const contentCss = readUtf8('content/content.css');

  const header = buildUserscriptHeader(version);

  const placeholder = '__NATIVEREAD_PAGE_CSS__';
  const runtimeSource = readUtf8('scripts/userscript/runtime.js').replace(/^(\/\/[^\n]*\n)+/, '');
  if (runtimeSource.split(placeholder).length !== 2) {
    throw new Error(`scripts/userscript/runtime.js must contain ${placeholder} exactly once`);
  }
  const runtimeJs = runtimeSource.replace(placeholder, () => JSON.stringify(contentCss));

  // `globalThis` is a private object in the bundle (see below); any other global would read as undefined.
  const bundled = { configJs, siteAnalyzerJs, codeOverlayJs, rendererJs, runtimeJs };
  for (const [name, source] of Object.entries(bundled)) {
    for (const [, prop] of source.matchAll(/\bglobalThis\.(\w+)/g)) {
      if (!/^(KCT\w+|scheduler)$/.test(prop)) {
        throw new Error(`${name} uses globalThis.${prop}, which the userscript bundle does not provide`);
      }
    }
  }

  const output = [
    header,
    '',
    // Android injects this file into the page's own world, so the shared modules hang off a private
    // object instead of window, where page script could call KCTConfig or swap in its own.
    '((pageGlobal, globalThis) => {',
    '',
    configJs.trim(),
    '',
    siteAnalyzerJs.trim(),
    '',
    codeOverlayJs.trim(),
    '',
    rendererJs.trim(),
    '',
    runtimeJs.trim(),
    '',
    '})(globalThis, { scheduler: globalThis.scheduler });',
    ''
  ].join('\n');

  const outPath = path.join(DOCS_DIR, 'nativeread.user.js');
  fs.writeFileSync(outPath, output, 'utf8');
  console.log(`[build-mobile] Generated ${outPath} (${Buffer.byteLength(output)} bytes)`);
  writeUserscriptMeta(header);
}

function buildAndroidExtensionZip() {
  const zipPath = path.join(DOCS_DIR, 'nativeread-android-extension.zip');
  if (fs.existsSync(zipPath)) {
    fs.unlinkSync(zipPath);
  }
  const readmeFiles = fs
    .readdirSync(ROOT)
    .filter((name) => /^README(\.[A-Za-z0-9_-]+)?\.md$/.test(name));
  const itemsToInclude = [
    'manifest.json',
    'shared',
    'background',
    'content',
    'popup',
    'options',
    'viewer',
    'vendor',
    'icons',
    'LICENSE',
    ...readmeFiles
  ].filter((rel) => fs.existsSync(path.join(ROOT, rel)));

  execFileSync('zip', ['-rq', zipPath, ...itemsToInclude], { cwd: ROOT });
  const stat = fs.statSync(zipPath);
  console.log(`[build-mobile] Generated ${zipPath} (${stat.size} bytes)`);
}

// Generate docs/providers.js from shared/config.js so the PWA never carries a stale copy.
function writePwaProviders() {
  const vm = require('vm');
  const sandbox = { console };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readUtf8('shared/config.js'), sandbox, { filename: 'shared/config.js' });
  const presets = sandbox.KCTConfig && sandbox.KCTConfig.PROVIDER_PRESETS;
  if (!presets || typeof presets !== 'object' || !presets.custom) {
    throw new Error('shared/config.js did not expose KCTConfig.PROVIDER_PRESETS (with a custom entry)');
  }
  for (const [id, p] of Object.entries(presets)) {
    if (p.id !== id || !p.protocol || !p.label || typeof p.baseUrl !== 'string') {
      throw new Error(`Provider preset "${id}" is missing id/protocol/label/baseUrl`);
    }
  }
  const outPath = path.join(DOCS_DIR, 'providers.js');
  const content =
    '// AUTO-GENERATED by scripts/build-mobile.js from shared/config.js — do not edit.\n' +
    `export const PROVIDER_PRESETS = ${JSON.stringify(presets, null, 2)};\n`;
  fs.writeFileSync(outPath, content, 'utf8');
  console.log(`[build-mobile] Generated ${outPath} (${Object.keys(presets).length} providers)`);
}

// Generate docs/tuning.js: the speed settings the PWA shares with the extension.
function writePwaTuning() {
  const configJs = readUtf8('shared/config.js');
  const shared = configJs.match(/\n *\/\/ <shared-with-pwa>[^\n]*\n([\s\S]*?)\n *\/\/ <\/shared-with-pwa>/);
  const isLocal = configJs.match(/\n  function isLocalEndpoint\([\s\S]*?\n  \}/);
  if (!shared || !isLocal) throw new Error('shared/config.js lost its <shared-with-pwa> part');
  const outPath = path.join(DOCS_DIR, 'tuning.js');
  const code = `${isLocal[0].slice(1)}\n\n${shared[1]}`.replace(/^ {2}/gm, '');
  fs.writeFileSync(
    outPath,
    '// AUTO-GENERATED by scripts/build-mobile.js from shared/config.js — do not edit.\n' +
      `${code.trim()}\n\nexport {\n  getMaxParallelRequests, noteRateLimit, importRateLimits, parseRetryDelayMs, getRateLimitWaitMs, translateInParallel, tuneRequestBody, relaxRequestBody\n};\n`,
    'utf8'
  );
  console.log(`[build-mobile] Generated ${outPath}`);
}

function syncNativeMobileAssets() {
  const androidAssetsDir = path.join(ROOT, 'mobile', 'android', 'app', 'src', 'main', 'assets');
  if (fs.existsSync(path.join(ROOT, 'mobile', 'android', 'app', 'src', 'main'))) {
    ensureDir(androidAssetsDir);
    fs.copyFileSync(
      path.join(DOCS_DIR, 'nativeread.user.js'),
      path.join(androidAssetsDir, 'nativeread.user.js')
    );
    const pwaDest = path.join(androidAssetsDir, 'pwa');
    ensureDir(pwaDest);
    for (const file of ['index.html', 'app.js', 'app.css', 'ui.css', 'providers.js', 'tuning.js', 'pdf-layout.mjs', 'manifest.webmanifest']) {
      const src = path.join(DOCS_DIR, file);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(pwaDest, file));
      }
    }
    copyDirectory(path.join(DOCS_DIR, 'icons'), path.join(pwaDest, 'icons'));
    copyDirectory(path.join(DOCS_DIR, 'vendor', 'pdfjs'), path.join(pwaDest, 'vendor', 'pdfjs'));
    console.log(`[build-mobile] Synced Android native assets -> ${androidAssetsDir}`);
  }

  const appleExtRes = path.join(ROOT, 'mobile', 'apple', 'NativeRead', 'Shared (Extension)', 'Resources');
  if (fs.existsSync(appleExtRes)) {
    const extManifest = JSON.parse(readUtf8('manifest.json'));
    delete extManifest.minimum_chrome_version;
    // Lets the extension read the settings saved in the iOS/macOS app. Chrome has no such app, and the
    // permission would only show its users a warning.
    extManifest.permissions = [...extManifest.permissions, 'nativeMessaging'];
    fs.writeFileSync(
      path.join(appleExtRes, 'manifest.json'),
      JSON.stringify(extManifest, null, 2) + '\n',
      'utf8'
    );
    for (const dir of ['shared', 'background', 'content', 'popup', 'options', 'viewer', 'vendor', 'icons']) {
      const srcDir = path.join(ROOT, dir);
      if (fs.existsSync(srcDir)) {
        copyDirectory(srcDir, path.join(appleExtRes, dir));
      }
    }
    console.log(`[build-mobile] Synced Safari Web Extension resources -> ${appleExtRes}`);
  }

  const appleAppRes = path.join(ROOT, 'mobile', 'apple', 'NativeRead', 'Shared (App)', 'Resources');
  if (fs.existsSync(appleAppRes)) {
    fs.copyFileSync(
      path.join(DOCS_DIR, 'nativeread.user.js'),
      path.join(appleAppRes, 'nativeread.user.js')
    );
    console.log(`[build-mobile] Synced Apple host app userscript -> ${appleAppRes}`);
  }
}

function main() {
  const version = readReleaseVersion();
  console.log(`[build-mobile] Release version ${version}`);

  ensureDir(DOCS_DIR);

  // 1. Copy vendor/pdfjs/* -> docs/vendor/pdfjs/, icons/* -> docs/icons/, and shared/{pdf-layout.mjs,ui.css} -> docs/
  copyDirectory(path.join(ROOT, 'vendor', 'pdfjs'), path.join(DOCS_DIR, 'vendor', 'pdfjs'));
  copyDirectory(path.join(ROOT, 'icons'), path.join(DOCS_DIR, 'icons'));
  for (const file of ['pdf-layout.mjs', 'ui.css']) {
    fs.copyFileSync(path.join(ROOT, 'shared', file), path.join(DOCS_DIR, file));
  }

  // 2. Write docs/.nojekyll so GitHub Pages serves .mjs and all assets without Jekyll filtering
  fs.writeFileSync(path.join(DOCS_DIR, '.nojekyll'), '', 'utf8');

  // 3. Sync version into PWA service worker cache name & index.html badge
  syncPwaVersion(version);

  // 3b. Generate docs/providers.js (PWA provider registry) from shared/config.js
  writePwaProviders();
  writePwaTuning();

  // 4. Build docs/nativeread.user.js and docs/nativeread.meta.js
  buildUserscript(version);

  // 5. Build docs/nativeread-android-extension.zip
  buildAndroidExtensionZip();

  // 6. Write docs/version.json
  writeVersionJson(version);

  // 7. Sync native mobile app assets when mobile/ workspaces are present
  syncNativeMobileAssets();
}

main();
