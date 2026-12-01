import { decodeLink } from './decode.js';

const input = document.querySelector('#happ-link');
const form = document.querySelector('#decode-form');
const decodeButton = document.querySelector('#decode-button');
const decodeLabel = document.querySelector('#decode-label');
const inputAction = document.querySelector('#input-action');
const pasteIcon = document.querySelector('#paste-icon');
const clearIcon = document.querySelector('#clear-icon');
const copyButton = document.querySelector('#copy-button');
const copyIcon = document.querySelector('#copy-icon');
const copiedIcon = document.querySelector('#copied-icon');
const copyToast = document.querySelector('#copy-toast');
const result = document.querySelector('#result-link');
const notice = document.querySelector('#notice');
const inputFormat = document.querySelector('#input-format');
let revision = 0;
let copyRevision = 0;
let copyToastTimer;

/** Убирает уведомление и возвращает кнопке обычную иконку копирования. */
function hideCopyToast() {
  clearTimeout(copyToastTimer);
  copyToastTimer = undefined;
  copyToast.hidden = true;
  copyIcon.toggleAttribute('hidden', false);
  copiedIcon.toggleAttribute('hidden', true);
  copyButton.setAttribute('aria-label', 'Скопировать ссылку');
  copyButton.title = 'Скопировать ссылку';
}

/** Показывает подтверждение копирования над интерфейсом на две секунды. */
function showCopyToast() {
  copyIcon.toggleAttribute('hidden', true);
  copiedIcon.toggleAttribute('hidden', false);
  copyButton.setAttribute('aria-label', 'Скопировано');
  copyButton.title = 'Скопировано';
  copyToast.hidden = false;
  copyToastTimer = setTimeout(hideCopyToast, 2000);
}

/** Обновляет сообщение без вывода пользовательской ссылки или внутренних ошибок. */
function showNotice(message = '', error = false) {
  notice.textContent = message;
  notice.classList.toggle('error', error);
  input.setAttribute('aria-invalid', String(error));
}

/** Удаляет прежний результат сразу при изменении исходной ссылки. */
function resetResult() {
  revision += 1;
  copyRevision += 1;
  result.value = '';
  copyButton.disabled = true;
  hideCopyToast();
  decodeLabel.textContent = 'Расшифровать';
  form.removeAttribute('aria-busy');
  decodeButton.disabled = !input.value.trim();
  const hasText = Boolean(input.value);
  pasteIcon.toggleAttribute('hidden', hasText);
  clearIcon.toggleAttribute('hidden', !hasText);
  const actionLabel = hasText ? 'Очистить поле' : 'Вставить из буфера';
  inputAction.setAttribute('aria-label', actionLabel);
  inputAction.title = actionLabel;
  const format = /^happ:\/\/(crypt(?:[2345])?|add)\//.exec(input.value.trim())?.[1];
  inputFormat.textContent = format ? format.toUpperCase() : 'HAPP';
  showNotice();
}

/** Расшифровывает текущий ввод после отрисовки состояния ожидания. */
async function run(event) {
  event.preventDefault();
  resetResult();
  const currentRevision = revision;
  const value = input.value;
  decodeButton.disabled = true;
  decodeLabel.textContent = 'Расшифровываю…';
  form.setAttribute('aria-busy', 'true');

  await new Promise((resolve) => setTimeout(resolve, 30));
  if (currentRevision !== revision) return;

  try {
    const decoded = decodeLink(value);
    result.value = decoded.url;
    copyButton.disabled = false;
    inputFormat.textContent = decoded.format.toUpperCase();
  } catch (error) {
    showNotice(error.message, true);
  } finally {
    form.removeAttribute('aria-busy');
    decodeLabel.textContent = 'Расшифровать';
    decodeButton.disabled = !input.value.trim();
  }
}

/** Копирует результат по явному действию пользователя с ручным запасным вариантом. */
async function copyResult() {
  if (!result.value) return;
  const value = result.value;
  const currentRevision = revision;
  const currentCopyRevision = ++copyRevision;
  hideCopyToast();
  showNotice();
  try {
    await navigator.clipboard.writeText(value);
    if (currentRevision !== revision || currentCopyRevision !== copyRevision) return;
    showCopyToast();
  } catch {
    if (currentRevision !== revision || currentCopyRevision !== copyRevision) return;
    result.focus();
    result.select();
    showNotice('Скопируй выделенную ссылку вручную.');
  }
}

/** В пустом поле вставляет текст из буфера, в заполненном очищает ввод и результат. */
async function handleInputAction() {
  if (input.value) {
    input.value = '';
    resetResult();
    input.focus();
    return;
  }

  const currentRevision = revision;
  try {
    const value = await navigator.clipboard.readText();
    if (currentRevision !== revision) return;
    input.value = value;
    resetResult();
    input.focus();
  } catch {
    if (currentRevision !== revision) return;
    input.focus();
    showNotice('Вставь ссылку через Ctrl / ⌘ + V или меню поля.');
  }
}

form.addEventListener('submit', run);
input.addEventListener('input', resetResult);
copyButton.addEventListener('click', copyResult);
inputAction.addEventListener('click', handleInputAction);
input.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    if (!decodeButton.disabled) form.requestSubmit();
  }
});
window.addEventListener('pagehide', () => {
  input.value = '';
  resetResult();
});
// Очищает значения, которые браузер мог восстановить после перезагрузки или возврата назад.
window.addEventListener('pageshow', () => {
  input.value = '';
  resetResult();
});
