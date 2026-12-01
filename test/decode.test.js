import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import forge from 'node-forge';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { decodeLink, MAX_INPUT_LENGTH } from '../src/decode.js';
import keys from '../data/keys.json' with { type: 'json' };
import example from '../data/example.json' with { type: 'json' };

const legacyUrl = 'https://example.com/subscription?token=public-test&name=Тест';
const httpUrl = legacyUrl.replace('https:', 'http:');
const uppercaseHttpUrl = httpUrl.replace('http:', 'HTTP:');
const legacyLongUrl = `https://example.com/subscription?token=${'a'.repeat(1600)}&name=Тест`;
const legacyKeys = new Map();

/** Шифрует фикстуру открытым RSA-ключом стандартным PKCS#1 v1.5. */
function encryptLegacy(format, url, urlSafe = false) {
  if (!legacyKeys.has(format)) {
    const body = keys.legacy[format].match(/.{1,64}/g).join('\n');
    const privateKey = forge.pki.privateKeyFromPem(`-----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END RSA PRIVATE KEY-----`);
    legacyKeys.set(format, forge.pki.setRsaPublicKey(privateKey.n, privateKey.e));
  }

  const key = legacyKeys.get(format);
  const size = Math.ceil(key.n.bitLength() / 8) - 11;
  const plaintext = Buffer.from(url);
  const blocks = [];
  for (let offset = 0; offset < plaintext.length; offset += size) {
    const encrypted = key.encrypt(plaintext.subarray(offset, offset + size).toString('latin1'), 'RSAES-PKCS1-V1_5');
    blocks.push(Buffer.from(encrypted, 'latin1'));
  }

  return `happ://${format}/${Buffer.concat(blocks).toString(urlSafe ? 'base64url' : 'base64')}`;
}

/** Создаёт crypt5-вектор с выбранным стандартным или salted заголовком. */
function encryptCrypt5(url, salted) {
  const marker = Object.keys(keys.crypt5)[0];
  const body = keys.crypt5[marker].match(/.{1,64}/g).join('\n');
  const privateKey = forge.pki.privateKeyFromPem(`-----BEGIN PRIVATE KEY-----\n${body}\n-----END PRIVATE KEY-----`);
  const publicKey = forge.pki.setRsaPublicKey(privateKey.n, privateKey.e);
  const key = randomBytes(32);
  const nonce = Buffer.from('publicnonce!');
  const salt = Buffer.from('testsalt');
  const rsaValue = Buffer.from(key);
  if (salted) {
    for (let index = 0; index < rsaValue.length; index += 1) rsaValue[index] ^= salt[index % salt.length];
  }

  /** Переставляет символы по группам без вызова функций декодера. */
  function shuffled(value, width) {
    let result = '';
    for (let offset = 0; offset < value.length; offset += width * 2) {
      const block = value.slice(offset, offset + width * 2);
      result += block.length === width * 2 ? block.slice(width) + block.slice(0, width) : block;
    }

    return result;
  }

  const encryptedUrl = Buffer.from(chacha20poly1305(key, nonce).encrypt(Buffer.from(shuffled(Buffer.from(url).toString('base64'), 1)))).toString('base64');
  const encryptedKey = Buffer.from(publicKey.encrypt(shuffled(rsaValue.toString('base64'), 1), 'RSAES-PKCS1-V1_5'), 'latin1').toString('base64');
  const header = salted ? nonce.toString() + '!!' + salt.toString() : nonce.toString();
  const packed = `${marker.slice(0, 4)}${header}${encryptedUrl.length}:${encryptedUrl}${encryptedKey}${marker.slice(4)}`;

  return `happ://crypt5/${shuffled(packed, 2)}`;
}

for (const format of ['crypt', 'crypt2', 'crypt3', 'crypt4']) {
  test(`${format}: несколько RSA-блоков, UTF-8 и оба алфавита Base64`, () => {
    for (const [url, urlSafe] of [[legacyUrl, false], [legacyLongUrl, true]]) {
      assert.deepEqual(decodeLink(encryptLegacy(format, url, urlSafe)), { url, format });
    }
  });
}

test('crypt5: публичный salted-вектор из независимого декодера', () => {
  assert.deepEqual(decodeLink(example.link), { url: example.url, format: 'crypt5' });
});

for (const salted of [false, true]) {
  test(`crypt5: ${salted ? 'salted/XOR' : 'обычный'} заголовок и длинный UTF-8 URL`, () => {
    assert.deepEqual(decodeLink(encryptCrypt5(legacyLongUrl, salted)), { url: legacyLongUrl, format: 'crypt5' });
  });
}

test('crypt5: изменение шифротекста отклоняется при проверке Poly1305', () => {
  const position = 200;
  const replacement = example.link[position] === 'A' ? 'B' : 'A';
  const damaged = example.link.slice(0, position) + replacement + example.link.slice(position + 1);
  assert.throws(() => decodeLink(damaged), /Не удалось проверить crypt5/);
});

test('crypt5: неизвестный ключ даёт понятную ошибку без внешнего fallback', () => {
  assert.throws(() => decodeLink(`happ://crypt5/${'z'.repeat(120)}`), /нет ключа совместимости/);
});

test('HTTP/HTTPS и happ://add сохраняют токен и возвращают правильный формат', () => {
  for (const [input, url, format] of [
    [legacyUrl, legacyUrl, 'https'],
    [httpUrl, httpUrl, 'http'],
    [uppercaseHttpUrl, uppercaseHttpUrl, 'http'],
    [`happ://add/${legacyUrl}`, legacyUrl, 'add'],
  ]) {
    assert.deepEqual(decodeLink(`  ${input}\n`), { url, format });
  }
});

test('многострочный перенос зашифрованной ссылки не портит payload', () => {
  const wrapped = example.link.slice(0, 90) + '\n' + example.link.slice(90);
  assert.equal(decodeLink(wrapped).url, example.url);
});

test('неполный RSA-блок, пустой ввод, неизвестный формат и слишком длинная строка отклоняются', () => {
  for (const input of ['', 'happ://crypt1/AAAA', 'happ://crypt/AAAA', 'random text', 'a'.repeat(MAX_INPUT_LENGTH + 1)]) {
    assert.throws(() => decodeLink(input));
  }
});

test('вредоносные схемы отклоняются в прямом и расшифрованном результате', () => {
  for (const value of ['javascript:alert(1)', 'data:text/html,test', 'file:///etc/passwd', 'не ссылка']) {
    assert.throws(() => decodeLink(`happ://add/${value}`));
    assert.throws(() => decodeLink(encryptLegacy('crypt', value)));
  }
});

test('использование неправильного RSA-ключа не возвращает результат', () => {
  const link = encryptLegacy('crypt2', legacyUrl).replace('crypt2/', 'crypt3/');
  assert.throws(() => decodeLink(link));
});
