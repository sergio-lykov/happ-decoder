'use strict';
'require view';
'require happdecoder';

return view.extend({
  /** Создаёт форму LuCI без сохранения ссылки в настройках роутера. */
  render: function() {
    var revision = 0;
    var copyRevision = 0;
    var input = E('textarea', {
      id: 'happ-decoder-input', rows: 5, maxlength: happdecoder.MAX_INPUT_LENGTH,
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
      placeholder: 'happ://crypt5/…', style: 'width:100%;font-family:monospace',
      input: resetResult,
      keydown: function(event) {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          if (!decodeButton.disabled) decode();
        }
      },
    });
    var result = E('input', {
      id: 'happ-decoder-result', type: 'text', readonly: true, autocomplete: 'off',
      spellcheck: 'false', placeholder: '—', style: 'width:100%;font-family:monospace',
    });
    var notice = E('p', { id: 'happ-decoder-notice', role: 'status', 'aria-live': 'polite' });
    var inputButton = E('button', { type: 'button', class: 'cbi-button', click: inputAction }, 'Вставить');
    var decodeButton = E('button', {
      type: 'button', class: 'cbi-button cbi-button-action', disabled: true, click: decode,
    }, 'Расшифровать');
    var copyButton = E('button', {
      type: 'button', class: 'cbi-button', disabled: true, click: copy,
    }, 'Скопировать');

    /** Сбрасывает результат при любом изменении ввода. */
    function resetResult() {
      revision += 1;
      copyRevision += 1;
      result.value = '';
      copyButton.disabled = true;
      decodeButton.disabled = !input.value.trim();
      decodeButton.textContent = 'Расшифровать';
      inputButton.textContent = input.value ? 'Очистить' : 'Вставить';
      notice.textContent = '';
      input.removeAttribute('aria-invalid');
    }

    /** Читает буфер по нажатию или очищает заполненное поле. */
    async function inputAction() {
      if (input.value) {
        input.value = '';
        resetResult();
        input.focus();
        return;
      }

      var currentRevision = revision;
      try {
        var text = await navigator.clipboard.readText();
        if (currentRevision !== revision) return;
        input.value = text;
        resetResult();
      } catch {
        if (currentRevision !== revision) return;
        notice.textContent = 'Вставь ссылку через Ctrl / ⌘ + V или меню поля.';
      }
      input.focus();
    }

    /** Расшифровывает ссылку после отрисовки состояния ожидания. */
    async function decode() {
      resetResult();
      var currentRevision = revision;
      var value = input.value;
      decodeButton.disabled = true;
      decodeButton.textContent = 'Расшифровываю…';
      await new Promise(function(resolve) { setTimeout(resolve, 30); });
      if (currentRevision !== revision) return;

      try {
        result.value = happdecoder.decodeLink(value).url;
        copyButton.disabled = false;
      } catch (error) {
        notice.textContent = error.message;
        input.setAttribute('aria-invalid', 'true');
      } finally {
        decodeButton.disabled = !input.value.trim();
        decodeButton.textContent = 'Расшифровать';
      }
    }

    /** Копирует результат, включая LuCI по HTTP без Clipboard API. */
    async function copy() {
      if (!result.value) return;
      var currentRevision = revision;
      var currentCopyRevision = ++copyRevision;
      notice.textContent = '';
      try {
        await navigator.clipboard.writeText(result.value);
        if (currentRevision === revision && currentCopyRevision === copyRevision) {
          notice.textContent = 'Скопировано';
        }
      } catch {
        if (currentRevision !== revision || currentCopyRevision !== copyRevision) return;
        result.focus();
        result.select();
        try {
          if (document.execCommand('copy')) {
            notice.textContent = 'Скопировано';
            return;
          }
        } catch {
          // При запрете автоматического копирования выделение остаётся для ручного.
        }
        notice.textContent = 'Скопируй выделенную ссылку вручную.';
      }
    }

    window.addEventListener('pagehide', function() {
      input.value = '';
      resetResult();
    });

    return E('div', { class: 'cbi-map' }, [
      E('h2', {}, 'Happ Decoder'),
      E('div', { class: 'cbi-section' }, [
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title', for: input.id }, 'Ссылка'),
          E('div', { class: 'cbi-value-field' }, [
            input,
            E('div', { class: 'cbi-page-actions' }, [inputButton, ' ', decodeButton]),
          ]),
        ]),
        E('div', { class: 'cbi-value' }, [
          E('label', { class: 'cbi-value-title', for: result.id }, 'Результат'),
          E('div', { class: 'cbi-value-field' }, [
            result,
            E('div', { class: 'cbi-page-actions' }, [copyButton]),
            notice,
          ]),
        ]),
      ]),
    ]);
  },

  handleSaveApply: null,
  handleSave: null,
  handleReset: null,
});
