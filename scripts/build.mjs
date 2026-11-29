// Bundles src/ into one self-contained index.html (scripts, styles and the dataset inline),
// so the same file runs on Vercel, from a double-click, or as a hosted artifact.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const result = await build({
  entryPoints: [join(root, 'src/main.js')],
  bundle: true, format: 'iife', platform: 'browser', target: ['es2020'], minify: true, write: false,
  loader: { '.json': 'json' },
  external: ['fs', 'path', 'crypto', 'stream', 'node:fs', 'node:path', 'node:crypto', 'node:stream'],
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning', legalComments: 'none',
});
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = readFileSync(join(root, 'src/styles.css'), 'utf8');
const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>T-Minus: CampusFest sponsorship growth center</title>
<meta name="description" content="Sponsorship command center for CampusFest: funnel analytics as of any date, campaign and task management, and a data-grounded copilot.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,100..900&display=swap" rel="stylesheet">
<style>${css}</style>
</head>
<body>
<div id="root"><noscript>T-Minus needs JavaScript.</noscript></div>
<script>${js}</script>
</body>
</html>
`;
writeFileSync(join(root, 'index.html'), page);
console.log(`index.html ${(page.length / 1024).toFixed(0)} KB (script ${(js.length / 1024).toFixed(0)} KB, css ${(css.length / 1024).toFixed(0)} KB)`);
