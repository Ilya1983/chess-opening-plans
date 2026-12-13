// Copies the browser files the page needs out of node_modules into web/static,
// so the app serves everything itself and runs offline.
//   chessground: its ES modules and the three stylesheets -> web/static/vendor/chessground/
//   fonts: Atkinson Hyperlegible Next (400, 700) and the Noto Sans Symbols 2 subset
//          with the chess figurines, plus their SIL Open Font License files -> web/static/fonts/
import { cpSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const nm = join(root, 'node_modules');
const stat = join(root, 'web', 'static');

const cgSrc = join(nm, '@lichess-org', 'chessground');
const cgDest = join(stat, 'vendor', 'chessground');
rmSync(cgDest, { recursive: true, force: true });
mkdirSync(cgDest, { recursive: true });
for (const f of readdirSync(join(cgSrc, 'dist'))) {
  if (f.endsWith('.js') && !f.endsWith('.min.js')) cpSync(join(cgSrc, 'dist', f), join(cgDest, f));
}
for (const f of ['chessground.base.css', 'chessground.brown.css', 'chessground.cburnett.css']) {
  cpSync(join(cgSrc, 'assets', f), join(cgDest, f));
}
cpSync(join(cgSrc, 'LICENSE'), join(cgDest, 'LICENSE'));

const fontDest = join(stat, 'fonts');
rmSync(fontDest, { recursive: true, force: true });
mkdirSync(fontDest, { recursive: true });
const fonts = [
  [
    'atkinson-hyperlegible-next',
    [
      'atkinson-hyperlegible-next-latin-400-normal.woff2',
      'atkinson-hyperlegible-next-latin-700-normal.woff2',
    ],
  ],
  ['noto-sans-symbols-2', ['noto-sans-symbols-2-symbols-400-normal.woff2']],
];
for (const [pkg, files] of fonts) {
  const dir = join(nm, '@fontsource', pkg);
  for (const f of files) cpSync(join(dir, 'files', f), join(fontDest, f));
  cpSync(join(dir, 'LICENSE'), join(fontDest, `${pkg}.LICENSE.txt`));
}
console.log('vendor: chessground and fonts copied into web/static');
