import { build, context } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const mode = process.argv[2] ?? '';
const define = { VERSION: JSON.stringify(pkg.version) };
const banner = "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);";

const server = {
  entryPoints: { wikeep: 'src/server/main.ts', reader: 'src/server/reader.ts' }, outdir: 'dist', bundle: true, platform: 'node', format: 'esm', target: 'node22',
  splitting: true, chunkNames: 'server/[name]-[hash]', define, banner: { js: banner }, minifySyntax: true, legalComments: 'none', external: ['bufferutil', 'utf-8-validate'],
};
/** The drawing library fetches its fonts from another website when it cannot find them. A private wiki should never do that, so it only gets ours. */
const ownFonts = { name: 'own-fonts', setup: (b) => {
  let done = 0;
  b.onLoad({ filter: /@excalidraw[\\/]excalidraw[\\/]dist[\\/]prod[\\/]chunk-\w+\.js$/ }, (a) => {
    let contents = readFileSync(a.path, 'utf8');
    const from = contents.indexOf('`https://esm.sh/');
    if (from >= 0) {
      const to = contents.indexOf('/dist/prod/`', from) + 12;
      contents = `${contents.slice(0, from)}new URL("/excalidraw/",location.origin).toString()${contents.slice(to)}`;
      const lean = contents.replace(/\w+\(\w+,\.\.\.\w+\),(?=\w+\(\w+,\.\.\.\w+\),\w+\._initialized)/, '');
      if (lean !== contents) done++;
      contents = lean;
    }
    return { contents, loader: 'js' };
  });
  b.onEnd(() => { if (done !== 1) return { errors: [{ text: 'The drawing library changed. Check that it cannot load fonts from other websites.' }] }; });
} };
const client = {
  plugins: [ownFonts],
  entryPoints: { main: 'src/client/main.tsx' }, outdir: 'dist/public/app', bundle: true, format: 'esm', target: ['es2022', 'safari16.4'],
  splitting: true, minify: mode !== '--dev', conditions: ['production'], define: { ...define, 'process.env.NODE_ENV': '"production"', 'process.env.IS_PREACT': '"false"' }, entryNames: '[name]-[hash]', chunkNames: '[name]-[hash]', assetNames: '[name]-[hash]',
  loader: { '.woff2': 'file', '.woff': 'empty', '.ttf': 'empty' }, jsx: 'automatic', jsxImportSource: 'preact', legalComments: 'none', metafile: true, publicPath: '/app',
  alias: { yjs: './node_modules/yjs/dist/yjs.mjs', '@excalidraw/mermaid-to-excalidraw': './src/client/nothing.ts' },
  external: ['/plugins/*'],
};

if (mode === '--test') {
  rmSync('test/out', { recursive: true, force: true });
  const files = readdirSync('test').filter((f) => f.endsWith('.test.ts')).map((f) => join('test', f));
  await build({ entryPoints: files, outdir: 'test/out', bundle: true, platform: 'node', format: 'esm', target: 'node22', packages: 'external', define });
  process.exit(0);
}

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/public/app', { recursive: true });
cpSync('src/client/static', 'dist/public', { recursive: true });
cpSync('src/start.cjs', 'dist/start.cjs');
chmodSync('dist/start.cjs', 0o755);
cpSync('src/plugins', 'dist/plugins', { recursive: true });
// The drawing board's own fonts. Its 13 MB handwriting font for Chinese is left out, and the system font is used instead.
cpSync('node_modules/@excalidraw/excalidraw/dist/prod/fonts', 'dist/public/excalidraw/fonts', { recursive: true, filter: (f) => !f.includes('Xiaolai') });

function page(meta) {
  const out = Object.entries(meta.outputs).find(([, o]) => o.entryPoint === 'src/client/main.tsx');
  const js = out[0].split('/').pop();
  const css = out[1].cssBundle.split('/').pop();
  writeFileSync('dist/public/index.html', readFileSync('src/client/index.html', 'utf8').replace('%JS%', `/app/${js}`).replace('%CSS%', `/app/${css}`));
}

/** Every library we ship keeps its notice. The list is made from what really ends up in the build. */
function notices(...metas) {
  const names = new Set();
  for (const m of metas) for (const o of Object.values(m.outputs)) for (const [f, info] of Object.entries(o.inputs)) {
    if (!info.bytesInOutput && !/\.(woff2?|ttf)$/.test(f)) continue;
    const at = f.lastIndexOf('node_modules/');
    if (at >= 0) { const [a, b] = f.slice(at + 13).split('/'); names.add(f.slice(0, at + 13) + (a.startsWith('@') ? `${a}/${b}` : a)); }
  }
  const parts = [...names].sort().map((dir) => {
    const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
    return `${'='.repeat(78)}\n${p.name} ${p.version} (${typeof p.license === 'string' ? p.license : 'see below'})\n${p.homepage ?? ''}\n\n${file ? readFileSync(join(dir, file), 'utf8').trim() : `Licensed under ${JSON.stringify(p.license)}.`}\n`;
  });
  writeFileSync('THIRD-PARTY-LICENSES.txt', `Wikeep includes these open-source libraries.\n\n${parts.join('\n')}`.replaceAll('\r\n', '\n'));
  return names.size;
}

if (mode === '--dev') {
  const c = await context({ ...client, plugins: [ownFonts, { name: 'page', setup: (b) => b.onEnd((r) => { if (r.metafile && !r.errors.length) page(r.metafile); }) }] });
  await c.watch();
  let child;
  const s = await context({ ...server, plugins: [{ name: 'run', setup: (b) => b.onEnd((r) => { if (r.errors.length) return; child?.kill(); child = spawn(process.execPath, ['dist/wikeep.js', '--data', '.data'], { stdio: 'inherit' }); }) }] });
  await s.watch();
} else {
  const [s, c] = await Promise.all([build({ ...server, metafile: true }), build(client)]);
  page(c.metafile);
  chmodSync('dist/wikeep.js', 0o755);
  const n = notices(s.metafile, c.metafile);
  const kb = (o) => Math.round(Object.values(o).reduce((a, x) => a + x.bytes, 0) / 1024);
  const main = Object.entries(c.metafile.outputs).find(([, o]) => o.entryPoint === 'src/client/main.tsx');
  console.log(`Server ${kb(s.metafile.outputs)} KB. App ${kb(c.metafile.outputs)} KB in ${Object.keys(c.metafile.outputs).length} pieces, first piece ${Math.round(main[1].bytes / 1024)} KB. ${n} libraries credited.${existsSync('dist/public/index.html') ? '' : ' MISSING PAGE'}`);
}
