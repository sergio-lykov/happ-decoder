import { build } from 'esbuild';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const result = await build({
  absWorkingDir: root,
  entryPoints: ['src/main.js'],
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  legalComments: 'inline',
});

const script = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const style = await readFile(new URL('../src/style.css', import.meta.url), 'utf8');
const template = await readFile(new URL('../src/index.html', import.meta.url), 'utf8');
const forgeLicense = await readFile(new URL('../node_modules/node-forge/LICENSE', import.meta.url), 'utf8');
const nobleLicense = await readFile(new URL('../node_modules/@noble/ciphers/LICENSE', import.meta.url), 'utf8');
const notices = `node-forge\n${forgeLicense}\n\n@noble/ciphers\n${nobleLicense}`.replace(/-->/g, '-- >');

/** Вычисляет CSP-хеш точного содержимого встроенного ресурса. */
function hash(value) {
  return createHash('sha256').update(value).digest('base64');
}

const policy = [
  "default-src 'none'",
  `script-src 'sha256-${hash(script)}'`,
  `style-src 'sha256-${hash(style)}'`,
  "connect-src 'none'",
  "img-src data:",
  "font-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
].join('; ');

const html = template
  .replace('{{CSP}}', policy)
  .replace('{{STYLE}}', () => style)
  .replace('{{SCRIPT}}', () => script)
  .replace('{{LICENSES}}', () => notices);

const directory = new URL('../', import.meta.url);
const temporaryFile = new URL(`.index-${randomUUID()}.tmp`, directory);
try {
  await writeFile(temporaryFile, html, { flag: 'wx' });
  await rename(temporaryFile, new URL('index.html', directory));
} finally {
  await rm(temporaryFile, { force: true });
}
console.log(`Готово: index.html (${Math.round(Buffer.byteLength(html) / 1024)} КБ). Все ресурсы внутри файла.`);
