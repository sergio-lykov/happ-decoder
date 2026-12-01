import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];

test('сборка запрещает сетевые запросы, формы, фреймы, шрифты и воркеры', () => {
  for (const directive of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "frame-src 'none'", "font-src 'none'", "worker-src 'none'"]) {
    assert.ok(policy.split('; ').includes(directive), directive);
  }
  assert.ok(!policy.includes('unsafe-inline'));
  assert.ok(!policy.includes('unsafe-eval'));
});

test('хеши CSP совпадают с точным содержимым скрипта и стилей', () => {
  for (const tag of ['script', 'style']) {
    const matches = [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'g'))];
    assert.equal(matches.length, 1);
    const hash = createHash('sha256').update(matches[0][1]).digest('base64');
    assert.ok(policy.includes(`${tag}-src 'sha256-${hash}'`));
  }
});

test('страница не загружает внешние скрипты, стили, изображения и не содержит шаблонных заглушек', () => {
  assert.doesNotMatch(html, /<(?:script|img|iframe)[^>]+src\s*=/i);
  assert.doesNotMatch(html, /<link[^>]+href="(?!data:)/i);
  assert.doesNotMatch(html, /\{\{(?:SCRIPT|STYLE|CSP|LICENSES)\}\}/);
});

test('прикладной код не использует сеть, постоянное хранилище, cookie или журналирование', async () => {
  for (const name of ['main.js', 'decode.js']) {
    const source = await readFile(new URL(`../src/${name}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB)\b|document\.cookie|console\./);
  }
});
