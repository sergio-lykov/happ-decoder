import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const metadata = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const version = `${metadata.version}-1`;
const filename = `luci-app-happ-decoder_${version}_all.ipk`;
const directory = await mkdtemp(join(tmpdir(), 'happ-router-'));

try {
  const control = join(directory, 'control');
  const data = join(directory, 'data');
  const resources = join(data, 'www/luci-static/resources');
  const menu = join(data, 'usr/share/luci/menu.d');
  const docs = join(data, 'usr/share/doc/luci-app-happ-decoder');
  for (const path of [control, join(resources, 'view'), menu, docs]) {
    await mkdir(path, { recursive: true });
  }

  const bundle = await build({
    absWorkingDir: root,
    entryPoints: ['src/decode.js'],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'HappDecoder',
    platform: 'browser',
    target: ['es2022'],
    minify: true,
    legalComments: 'inline',
    banner: { js: "'use strict';\n'require baseclass';" },
    footer: { js: 'return baseclass.extend({ decodeLink: HappDecoder.decodeLink, MAX_INPUT_LENGTH: HappDecoder.MAX_INPUT_LENGTH });' },
  });
  const engine = bundle.outputFiles[0].text;
  const view = await readFile(join(root, 'router/view.js'));
  const menuContent = await readFile(join(root, 'router/menu.json'));
  const forgeLicense = await readFile(join(root, 'node_modules/node-forge/LICENSE'), 'utf8');
  const nobleLicense = await readFile(join(root, 'node_modules/@noble/ciphers/LICENSE'), 'utf8');
  const notices = `node-forge\n${forgeLicense}\n\n@noble/ciphers\n${nobleLicense}`;

  await writeFile(join(resources, 'happdecoder.js'), engine);
  await writeFile(join(resources, 'view/happ-decoder.js'), view);
  await writeFile(join(menu, 'luci-app-happ-decoder.json'), menuContent);
  await writeFile(join(docs, 'THIRD_PARTY_LICENSES'), notices);
  const installedSize = Buffer.byteLength(engine) + view.length + menuContent.length + Buffer.byteLength(notices);
  await writeFile(join(control, 'control'), [
    'Package: luci-app-happ-decoder',
    `Version: ${version}`,
    'Architecture: all',
    'Maintainer: Sergio Lykov <359785@gmail.com>',
    'Section: luci',
    'Priority: optional',
    'Depends: luci-base',
    `Installed-Size: ${installedSize}`,
    'Description: Local Happ subscription link decoder for LuCI',
    '',
  ].join('\n'));
  for (const script of ['postinst', 'postrm']) {
    await copyFile(join(root, 'router/refresh-cache.sh'), join(control, script));
    await chmod(join(control, script), 0o755);
  }

  await execute('tar', ['-czf', join(directory, 'data.tar.gz'), '-C', data, '.']);
  await execute('tar', ['-czf', join(directory, 'control.tar.gz'), '-C', control, '.']);
  await writeFile(join(directory, 'debian-binary'), '2.0\n');
  const archive = join(directory, filename);
  await execute('tar', ['-czf', archive, '-C', directory, './debian-binary', './data.tar.gz', './control.tar.gz']);
  await copyFile(archive, join(root, filename));
  console.log(`Готово: ${filename}. Установка: Система → Программное обеспечение → Загрузить пакет.`);
} finally {
  await rm(directory, { recursive: true, force: true });
}
