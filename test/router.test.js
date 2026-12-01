import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { webcrypto } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import example from '../data/example.json' with { type: 'json' };
import metadata from '../package.json' with { type: 'json' };

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));

/** Подставляет интерфейс классов, который использует загрузчик LuCI. */
function extend(properties) {
  return class {
    constructor() { Object.assign(this, properties); }
  };
}

/** Загружает упакованный движок и форму с управляемым буфером обмена. */
function createPage(engineSource, viewSource, clipboard, legacyCopy = false) {
  const elements = [];
  const pageEvents = new Map();
  const copied = [];
  const context = {
    TextEncoder, TextDecoder, URL, Uint8Array, ArrayBuffer, DataView, atob, btoa,
    setTimeout, clearTimeout, crypto: webcrypto,
    baseclass: { extend },
    view: { extend },
    navigator: { clipboard },
    addEventListener(name, callback) { pageEvents.set(name, callback); },
    document: {
      execCommand(command) {
        assert.equal(command, 'copy');
        const selected = elements.find((element) => element.selected);
        assert.ok(selected);
        if (legacyCopy) copied.push(selected.value);

        return legacyCopy;
      },
    },
    E(tag, attributes = {}, children = []) {
      const element = {
        tag, attributes: new Map(Object.entries(attributes)), children,
        value: '', disabled: false, textContent: typeof children === 'string' ? children : '',
        ...attributes,
        setAttribute(name, value) { this.attributes.set(name, value); },
        removeAttribute(name) { this.attributes.delete(name); },
        focus() { this.focused = true; },
        select() { this.selected = true; },
      };
      elements.push(element);

      return element;
    },
  };
  context.window = context;
  context.self = context;
  const Engine = runInNewContext(`(function() { ${engineSource}\n})()`, context, { timeout: 5000 });
  context.happdecoder = new Engine();
  const View = runInNewContext(`(function() { ${viewSource}\n})()`, context, { timeout: 5000 });
  const page = new View();
  page.render();

  return {
    engine: context.happdecoder,
    input: elements.find((element) => element.id === 'happ-decoder-input'),
    result: elements.find((element) => element.id === 'happ-decoder-result'),
    notice: elements.find((element) => element.id === 'happ-decoder-notice'),
    buttons: elements.filter((element) => element.tag === 'button'),
    copied, pageEvents, elements, page,
  };
}

test('пакет OpenWrt содержит нативную страницу LuCI и рабочий локальный декодер', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'happ-router-test-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  for (const name of ['src', 'scripts', 'data', 'router', 'package.json']) {
    await cp(join(root, name), join(directory, name), { recursive: true });
  }
  await symlink(join(root, 'node_modules'), join(directory, 'node_modules'), 'junction');
  await execute(process.execPath, ['scripts/build-router.mjs'], { cwd: directory, timeout: 30_000 });
  const archive = `luci-app-happ-decoder_${metadata.version}-1_all.ipk`;
  await execute('tar', ['-xzf', archive], { cwd: directory });
  assert.equal(await readFile(join(directory, 'debian-binary'), 'utf8'), '2.0\n');
  await execute('tar', ['-xzf', 'control.tar.gz'], { cwd: directory });
  const control = await readFile(join(directory, 'control'), 'utf8');
  assert.match(control, /^Package: luci-app-happ-decoder$/m);
  assert.match(control, /^Architecture: all$/m);
  assert.match(control, /^Depends: luci-base$/m);
  for (const name of ['postinst', 'postrm']) {
    assert.equal((await stat(join(directory, name))).mode & 0o777, 0o755);
    await execute('sh', ['-n', join(directory, name)]);
  }
  const listing = await execute('tar', ['-tzf', 'data.tar.gz'], { cwd: directory });
  assert.deepEqual(listing.stdout.trim().split('\n').filter((name) => !name.endsWith('/')).sort(), [
    './usr/share/doc/luci-app-happ-decoder/THIRD_PARTY_LICENSES',
    './usr/share/luci/menu.d/luci-app-happ-decoder.json',
    './www/luci-static/resources/happdecoder.js',
    './www/luci-static/resources/view/happ-decoder.js',
  ]);
  await execute('tar', ['-xzf', 'data.tar.gz'], { cwd: directory });
  const menu = JSON.parse(await readFile(join(directory, 'usr/share/luci/menu.d/luci-app-happ-decoder.json'), 'utf8'));
  assert.deepEqual(menu['admin/services/happ-decoder'], {
    title: 'Happ Decoder', order: 90, action: { type: 'view', path: 'happ-decoder' },
  });
  const resources = join(directory, 'www/luci-static/resources');
  const engineSource = await readFile(join(resources, 'happdecoder.js'), 'utf8');
  const viewSource = await readFile(join(resources, 'view/happ-decoder.js'), 'utf8');
  const written = [];
  const page = createPage(engineSource, viewSource, {
    readText: async () => example.link,
    writeText: async (value) => { written.push(value); },
  });
  const [paste, decode, copy] = page.buttons;
  assert.equal(decode.disabled, true);
  assert.equal(copy.disabled, true);
  assert.equal(page.elements.some((element) => element.tag === 'iframe'), false);
  assert.equal(page.page.handleSaveApply, null);
  await paste.click();
  assert.equal(paste.textContent, 'Очистить');
  await decode.click();
  assert.equal(page.result.value, example.url);
  await copy.click();
  assert.deepEqual(written, [example.url]);
  assert.equal(page.notice.textContent, 'Скопировано');
  await paste.click();
  assert.equal(page.input.value, '');
  assert.equal(page.result.value, '');
  assert.equal(copy.disabled, true);

  const http = createPage(engineSource, viewSource, undefined, true);
  await http.buttons[0].click();
  assert.match(http.notice.textContent, /Ctrl/);
  http.input.value = example.url;
  http.input.input();
  await http.buttons[1].click();
  await http.buttons[2].click();
  assert.deepEqual(http.copied, [example.url]);
  assert.equal(http.notice.textContent, 'Скопировано');
  http.input.value = 'неверная ссылка';
  http.input.input();
  assert.equal(http.result.value, '');
  await http.buttons[1].click();
  assert.equal(http.input.attributes.get('aria-invalid'), 'true');

  page.input.value = example.url;
  page.input.input();
  const pending = decode.click();
  await paste.click();
  await pending;
  assert.equal(page.result.value, '');
  assert.equal(decode.disabled, true);
  await paste.click();
  page.pageEvents.get('pagehide')();
  assert.equal(page.input.value, '');
  assert.equal(page.result.value, '');
});
