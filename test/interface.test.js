import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import example from '../data/example.json' with { type: 'json' };

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];

/** Запускает готовый бандл с элементами из HTML и управляемым буфером обмена. */
function createInterface({
  readText = async () => example.link,
  writeText = async () => {},
  schedule = setTimeout,
  cancel = clearTimeout,
} = {}) {
  const elements = new Map([...html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)].map(([tag, id]) => [id, {
    value: '',
    textContent: '',
    hidden: /\shidden[\s>]/.test(tag),
    disabled: /\sdisabled[\s>]/.test(tag),
    attributes: new Map(/\shidden[\s>]/.test(tag) ? [['hidden', '']] : []),
    listeners: new Map(),
    classList: { toggle() {} },
    addEventListener(name, callback) { this.listeners.set(name, callback); },
    setAttribute(name, value) { this.attributes.set(name, value); },
    removeAttribute(name) { this.attributes.delete(name); },
    toggleAttribute(name, force = !this.attributes.has(name)) {
      if (force) this.attributes.set(name, '');
      else this.attributes.delete(name);

      return force;
    },
    focus() { this.focused = true; },
    select() { this.selected = true; },
    trigger(name, event = { preventDefault() {} }) { return this.listeners.get(name)(event); },
  }]));
  const pageEvents = new Map();
  const context = {
    TextEncoder, TextDecoder, URL, Uint8Array, ArrayBuffer, DataView, atob, btoa,
    setTimeout: schedule,
    clearTimeout: cancel,
    crypto: webcrypto,
    document: {
      querySelector(selector) {
        const element = elements.get(selector.slice(1));
        assert.ok(element, `Элемент ${selector} должен существовать в готовом HTML`);

        return element;
      },
    },
    navigator: { clipboard: { readText, writeText } },
    addEventListener(name, callback) { pageEvents.set(name, callback); },
  };
  context.window = context;
  context.self = context;
  runInNewContext(script, context, { timeout: 5000 });
  pageEvents.get('pageshow')();

  return elements;
}

test('кнопка вставляет ссылку, меняется на крестик и очищает ввод с результатом', async () => {
  const copied = [];
  const page = createInterface({ writeText: async (value) => { copied.push(value); } });
  const action = page.get('input-action');
  assert.equal(action.attributes.get('aria-label'), 'Вставить из буфера');
  assert.equal(page.get('paste-icon').attributes.has('hidden'), false);
  assert.equal(page.get('clear-icon').attributes.has('hidden'), true);

  await action.trigger('click');
  assert.equal(page.get('happ-link').value, example.link);
  assert.equal(action.attributes.get('aria-label'), 'Очистить поле');
  assert.equal(page.get('paste-icon').attributes.has('hidden'), true);
  assert.equal(page.get('clear-icon').attributes.has('hidden'), false);

  await page.get('decode-form').trigger('submit');
  assert.equal(page.get('result-link').value, example.url);
  assert.equal(page.get('copy-button').disabled, false);
  assert.deepEqual(copied, []);
  await page.get('copy-button').trigger('click');
  assert.deepEqual(copied, [example.url]);
  assert.equal(page.get('copied-icon').attributes.has('hidden'), false);

  await action.trigger('click');
  assert.equal(page.get('happ-link').value, '');
  assert.equal(page.get('result-link').value, '');
  assert.equal(page.get('copy-button').disabled, true);
  assert.equal(page.get('decode-button').disabled, true);
  assert.equal(action.attributes.get('aria-label'), 'Вставить из буфера');
  assert.equal(page.get('paste-icon').attributes.has('hidden'), false);
  assert.equal(page.get('clear-icon').attributes.has('hidden'), true);
  assert.equal(page.get('copy-toast').hidden, true);
});

test('ручной ввод меняет кнопку и сразу сбрасывает предыдущий результат', async () => {
  const page = createInterface();
  const input = page.get('happ-link');
  await page.get('input-action').trigger('click');
  await page.get('decode-form').trigger('submit');

  input.value = 'неверная ссылка';
  input.trigger('input');
  assert.equal(page.get('result-link').value, '');
  assert.equal(page.get('copy-button').disabled, true);
  assert.equal(page.get('input-action').attributes.get('aria-label'), 'Очистить поле');
  await page.get('decode-form').trigger('submit');
  assert.equal(input.attributes.get('aria-invalid'), 'true');

  input.value = '';
  input.trigger('input');
  assert.equal(page.get('input-action').attributes.get('aria-label'), 'Вставить из буфера');
  assert.equal(page.get('notice').textContent, '');
});

test('запоздавшее чтение буфера не перезаписывает новый ввод', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const page = createInterface({ readText: () => promise });
  const pendingPaste = page.get('input-action').trigger('click');
  page.get('happ-link').value = 'https://example.com/new';
  page.get('happ-link').trigger('input');
  resolve(example.link);
  await pendingPaste;
  assert.equal(page.get('happ-link').value, 'https://example.com/new');
});

test('очистка во время ожидания расшифровки отменяет появление результата', async () => {
  const page = createInterface();
  await page.get('input-action').trigger('click');
  const pendingDecode = page.get('decode-form').trigger('submit');
  await page.get('input-action').trigger('click');
  await pendingDecode;
  assert.equal(page.get('result-link').value, '');
  assert.equal(page.get('decode-button').disabled, true);
});

test('недоступный буфер даёт ручную вставку и копирование', async () => {
  const page = createInterface({
    readText: async () => { throw new Error('denied'); },
    writeText: async () => { throw new Error('denied'); },
  });
  await page.get('input-action').trigger('click');
  assert.equal(page.get('happ-link').value, '');
  assert.match(page.get('notice').textContent, /Ctrl/);

  page.get('happ-link').value = example.url;
  page.get('happ-link').trigger('input');
  await page.get('decode-form').trigger('submit');
  await page.get('copy-button').trigger('click');
  assert.equal(page.get('result-link').selected, true);
  assert.equal(page.get('copied-icon').attributes.has('hidden'), true);
});

test('уведомление появляется отдельно от ошибок, исчезает по таймеру и сбрасывается при очистке', async () => {
  const timers = new Map();
  let timerId = 0;
  const page = createInterface({
    readText: async () => example.url,
    schedule(callback, delay) {
      if (delay !== 2000) return setTimeout(callback, delay);
      timers.set(++timerId, callback);

      return timerId;
    },
    cancel(id) {
      if (timers.has(id)) timers.delete(id);
      else clearTimeout(id);
    },
  });
  await page.get('input-action').trigger('click');
  await page.get('decode-form').trigger('submit');
  await page.get('copy-button').trigger('click');
  assert.equal(page.get('copy-toast').hidden, false);
  assert.equal(page.get('notice').textContent, '');
  assert.equal(page.get('copy-icon').attributes.has('hidden'), true);
  assert.equal(page.get('copied-icon').attributes.has('hidden'), false);

  const previousTimerId = timerId;
  await page.get('copy-button').trigger('click');
  assert.equal(timers.has(previousTimerId), false);
  assert.equal(timers.size, 1);
  timers.get(timerId)();
  assert.equal(page.get('copy-toast').hidden, true);
  assert.equal(page.get('copy-icon').attributes.has('hidden'), false);
  assert.equal(page.get('copied-icon').attributes.has('hidden'), true);
  assert.equal(page.get('copy-button').attributes.get('aria-label'), 'Скопировать ссылку');

  await page.get('copy-button').trigger('click');
  assert.equal(page.get('copy-toast').hidden, false);
  await page.get('input-action').trigger('click');
  assert.equal(page.get('copy-toast').hidden, true);
  assert.equal(timers.size, 0);
});
