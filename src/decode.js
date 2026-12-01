import forge from 'node-forge/lib/forge.js';
import 'node-forge/lib/rsa.js';
import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import keys from '../data/keys.json' with { type: 'json' };

export const MAX_INPUT_LENGTH = 32_768;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const keyCache = new Map();

/** Декодирует обычный и URL-safe Base64, в том числе без padding. */
function fromBase64(value) {
  const clean = value.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!clean || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    throw new Error('Повреждённые данные Base64. Скопируй ссылку целиком.');
  }

  const unpadded = clean.replace(/=+$/, '');
  if (unpadded.length % 4 === 1) {
    throw new Error('Ссылка обрезана. Скопируй её целиком.');
  }

  return Uint8Array.from(atob(unpadded), (char) => char.charCodeAt(0));
}

/** Меняет местами соседние блоки указанной ширины. */
function swapBlocks(bytes, width) {
  const result = bytes.slice();
  for (let offset = 0; offset + width * 2 <= result.length; offset += width * 2) {
    for (let index = 0; index < width; index += 1) {
      const left = offset + index;
      const right = left + width;
      [result[left], result[right]] = [result[right], result[left]];
    }
  }

  return result;
}

/** Загружает публично известный ключ совместимости из локальной таблицы. */
function privateKey(base64) {
  if (!keyCache.has(base64)) {
    const asn1 = forge.asn1.fromDer(forge.util.decode64(base64));
    keyCache.set(base64, forge.pki.privateKeyFromAsn1(asn1));
  }

  return keyCache.get(base64);
}

/** Расшифровывает один RSA-блок с PKCS#1 v1.5. */
function decryptRsa(ciphertext, key) {
  const binary = Array.from(ciphertext, (byte) => String.fromCharCode(byte)).join('');
  const plaintext = key.decrypt(binary, 'RSAES-PKCS1-V1_5');

  return Uint8Array.from(plaintext, (char) => char.charCodeAt(0));
}

/** Объединяет RSA-блоки старых форматов перед декодированием UTF-8. */
function decryptLegacy(payload, format) {
  const key = privateKey(keys.legacy[format]);
  const blockSize = Math.ceil(key.n.bitLength() / 8);
  const ciphertext = fromBase64(payload);
  if (ciphertext.length % blockSize !== 0) {
    throw new Error('Ссылка обрезана или повреждена: неполный RSA-блок.');
  }

  const blocks = [];
  for (let offset = 0; offset < ciphertext.length; offset += blockSize) {
    blocks.push(...decryptRsa(ciphertext.subarray(offset, offset + blockSize), key));
  }

  return decoder.decode(Uint8Array.from(blocks));
}

/** Расшифровывает тело crypt5 с обычным или salted/XOR заголовком. */
function decryptCrypt5Body(body, key, salted) {
  const nonce = body.subarray(0, 12);
  const lengthStart = salted ? 22 : 12;
  const salt = salted ? body.subarray(14, 22) : null;
  let lengthEnd = lengthStart;
  while (lengthEnd < body.length && body[lengthEnd] >= 48 && body[lengthEnd] <= 57) {
    lengthEnd += 1;
  }

  if (lengthEnd === lengthStart) {
    throw new Error('Не удалось прочитать заголовок crypt5.');
  }

  const length = Number(decoder.decode(body.subarray(lengthStart, lengthEnd)));
  const segmentStart = lengthEnd + 1;
  const rsaStart = segmentStart + length;
  if (!Number.isSafeInteger(length) || length <= 0 || rsaStart >= body.length) {
    throw new Error('Неполное тело crypt5.');
  }

  const ciphertext = fromBase64(decoder.decode(body.subarray(segmentStart, rsaStart)));
  const rsaCiphertext = fromBase64(decoder.decode(body.subarray(rsaStart)));
  const sessionKey = fromBase64(decoder.decode(swapBlocks(decryptRsa(rsaCiphertext, key), 1)));
  if (sessionKey.length !== 32) {
    throw new Error('Не удалось восстановить ключ crypt5.');
  }

  if (salt) {
    for (let index = 0; index < sessionKey.length; index += 1) {
      sessionKey[index] ^= salt[index % salt.length];
    }
  }

  try {
    const plaintext = chacha20poly1305(sessionKey, nonce).decrypt(ciphertext);

    return decoder.decode(fromBase64(decoder.decode(swapBlocks(plaintext, 1))));
  } finally {
    sessionKey.fill(0);
  }
}

/** Выбирает ключ crypt5 по маркеру и проверяет оба известных вида заголовка. */
function decryptCrypt5(payload) {
  const bytes = swapBlocks(encoder.encode(payload), 2);
  if (bytes.length < 21) {
    throw new Error('Ссылка crypt5 слишком короткая. Скопируй её целиком.');
  }

  const marker = decoder.decode(bytes.subarray(0, 4)) + decoder.decode(bytes.subarray(-4));
  if (!Object.hasOwn(keys.crypt5, marker)) {
    throw new Error('Для этой ссылки crypt5 пока нет ключа совместимости. Нужна обновлённая таблица ключей.');
  }

  const key = privateKey(keys.crypt5[marker]);
  const body = bytes.subarray(4, -4);
  for (const salted of [false, true]) {
    try {
      return decryptCrypt5Body(body, key, salted);
    } catch {
      // Другой известный заголовок допустим только при успешной проверке Poly1305.
    }
  }

  throw new Error('Не удалось проверить crypt5. Ссылка повреждена или её вариант пока не поддерживается.');
}

/** Проверяет результат, не открывая ссылку и не обращаясь к провайдеру. */
function subscriptionUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Результат не является ссылкой подписки HTTP или HTTPS.');
  }

  if (!['https:', 'http:'].includes(parsed.protocol)) {
    throw new Error('Поддерживаются только ссылки подписки HTTP и HTTPS.');
  }

  return value;
}

/** Возвращает URL подписки и формат без сетевых обращений или сохранения данных. */
export function decodeLink(input) {
  const value = input.trim();
  if (!value) throw new Error('Вставь ссылку Happ для расшифровки.');
  if (value.length > MAX_INPUT_LENGTH) throw new Error('Ссылка слишком длинная: максимум 32 768 символов.');

  if (/^https?:\/\//i.test(value)) {
    return { url: subscriptionUrl(value), format: new URL(value).protocol.slice(0, -1) };
  }

  if (value.startsWith('happ://add/')) {
    return { url: subscriptionUrl(value.slice('happ://add/'.length)), format: 'add' };
  }

  const match = /^happ:\/\/(crypt(?:[2345])?)\/([\s\S]+)$/.exec(value);
  if (!match) {
    throw new Error('Нужна ссылка happ://crypt… или happ://add/… Поддерживаются crypt, crypt2–crypt5.');
  }

  const [, format, rawPayload] = match;
  const payload = rawPayload.replace(/\s/g, '');
  let plaintext;
  try {
    plaintext = format === 'crypt5' ? decryptCrypt5(payload) : decryptLegacy(payload, format);
  } catch (error) {
    if (/^[А-ЯЁ]/.test(error.message)) throw error;

    throw new Error('Не удалось расшифровать ссылку. Проверь, что она скопирована целиком.');
  }

  return { url: subscriptionUrl(plaintext), format };
}
