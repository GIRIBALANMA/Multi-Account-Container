// build.mjs
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const targets = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
const buildTargets = targets.length > 0 ? targets : ['chromium', 'firefox'];

const entries = [
  { in: 'src/background.js', out: 'background' },
  { in: 'src/popup/popup.js', out: 'popup/popup' },
  { in: 'src/options/options.js', out: 'options/options' },
  { in: 'src/page/bridge.js', out: 'bridge' },
  { in: 'src/page/shim-main.js', out: 'shim-main' },
  { in: 'src/gate/gate.js', out: 'gate/gate' },
];

function copyDirSync(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

async function buildTarget(target) {
  const outdir = path.join('dist', target);
  fs.rmSync(outdir, { recursive: true, force: true });
  fs.mkdirSync(outdir, { recursive: true });

  // 1. Bundle JS files with esbuild (IIFE, ES2022 per D3)
  const entryPoints = {};
  for (const e of entries) {
    if (fs.existsSync(e.in)) {
      entryPoints[e.out] = e.in;
    }
  }

  await esbuild.build({
    entryPoints,
    outdir,
    bundle: true,
    format: 'iife',
    target: 'es2022',
    sourcemap: false,
    logLevel: 'info',
  });

  // 2. Copy manifest
  const manifestSrc = `manifest.${target}.json`;
  if (fs.existsSync(manifestSrc)) {
    fs.copyFileSync(manifestSrc, path.join(outdir, 'manifest.json'));
  } else {
    throw new Error(`Manifest not found: ${manifestSrc}`);
  }

  // 3. Copy icons
  if (fs.existsSync('src/icons')) {
    copyDirSync('src/icons', path.join(outdir, 'icons'));
  }

  // 4. Copy HTML and CSS assets
  const staticFiles = [
    { src: 'src/popup/popup.html', dest: 'popup/popup.html' },
    { src: 'src/popup/popup.css', dest: 'popup/popup.css' },
    { src: 'src/options/options.html', dest: 'options/options.html' },
    { src: 'src/options/options.css', dest: 'options/options.css' },
    { src: 'src/gate/gate.html', dest: 'gate/gate.html' },
  ];

  for (const file of staticFiles) {
    if (fs.existsSync(file.src)) {
      const destPath = path.join(outdir, file.dest);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(file.src, destPath);
    }
  }

  console.log(`Successfully built dist/${target}`);

  // 5. Package zip release artifact
  try {
    const { execSync } = await import('node:child_process');
    const zipPath = path.resolve(`dist/account-containers-${target}.zip`);
    if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    execSync(`cd "${outdir}" && zip -r -q "${zipPath}" .`);
    console.log(`Successfully packaged dist/account-containers-${target}.zip`);
  } catch (err) {
    console.warn(`Could not create zip for ${target}:`, err.message);
  }
}

for (const target of buildTargets) {
  await buildTarget(target);
}

