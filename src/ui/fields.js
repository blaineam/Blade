// Form controls generated from a tool's option schema. `values` is mutated in place.
import { h, pickFiles, button } from './dom.js';
import { t } from '../core/i18n.js';
import { choiceValue, choiceLabel } from '../core/registry.js';

let uid = 0;

export function optionField(option, values, onChange) {
  const id = `opt-${option.id}-${++uid}`;
  const set = (v) => { values[option.id] = v; onChange(); };
  const label = h('label', { for: id }, t(option.label));
  let control;
  const value = values[option.id];
  switch (option.type) {
    case 'bool':
      control = h('input', { id, type: 'checkbox', onchange: (e) => set(e.target.checked) });
      control.checked = !!value;
      return h('div.field.check', control, label, option.help && h('small', t(option.help)));
    case 'select': {
      control = h('select', { id, onchange: (e) => set(choiceValue(option.choices[e.target.selectedIndex])) },
        option.choices.map((c) => h('option', { value: String(choiceValue(c)) }, t(String(choiceLabel(c))))));
      control.value = String(value);
      break;
    }
    case 'textarea':
      control = h('textarea', { id, rows: 4, spellcheck: 'false', placeholder: option.placeholder ? t(option.placeholder) : null,
        oninput: (e) => set(e.target.value) });
      control.value = value ?? '';
      break;
    case 'color': {
      const text = h('input', { id, type: 'text', spellcheck: 'false', oninput: (e) => { sync(e.target.value); set(e.target.value); } });
      const swatch = h('input', { type: 'color', 'aria-label': t(option.label), oninput: (e) => { text.value = e.target.value; set(e.target.value); } });
      const sync = (v) => { if (/^#[0-9a-f]{6}$/i.test(v)) swatch.value = v; };
      text.value = value ?? '';
      sync(value);
      control = h('div.color-field', swatch, text);
      break;
    }
    case 'range': {
      const out = h('output', String(value));
      control = h('div.range-field',
        h('input', { id, type: 'range', min: String(option.min ?? 0), max: String(option.max ?? 100), step: String(option.step ?? 1),
          value: String(value), oninput: (e) => { out.textContent = e.target.value; set(Number(e.target.value)); } }),
        out);
      break;
    }
    case 'int':
    case 'number':
      control = h('input', { id, type: 'number', inputmode: 'decimal', step: String(option.step ?? (option.type === 'int' ? 1 : 'any')),
        min: option.min != null ? String(option.min) : null, max: option.max != null ? String(option.max) : null,
        oninput: (e) => set(e.target.value) });
      control.value = String(value ?? '');
      break;
    case 'file': {
      const name = h('small', value?.name || '');
      control = h('div.row', button(t('Choose file…'), async () => {
        const [file] = await pickFiles({ multiple: false });
        if (file) { name.textContent = file.name; set(file); }
      }), name);
      break;
    }
    default: {
      const input = h('input', { id, type: option.secret ? 'password' : 'text', spellcheck: 'false', autocapitalize: 'off',
        autocomplete: option.secret ? 'new-password' : 'off',
        placeholder: option.placeholder ? t(option.placeholder) : null, oninput: (e) => set(e.target.value) });
      input.value = value ?? '';
      control = option.secret
        ? h('div.row.secret-field', input, button(t('Show'), (e) => {
          const hidden = input.type === 'password';
          input.type = hidden ? 'text' : 'password';
          e.target.textContent = hidden ? t('Hide') : t('Show');
        }, 'small'))
        : input;
    }
  }
  return h(`div.field${option.type === 'textarea' ? '.wide' : ''}`, label, control, option.help && h('small', t(option.help)),
    option.secret && h('small', t('Never included in links or saved Blades.')));
}

export function optionForm(tool, values, onChange) {
  return h('div.options', tool.opts.map((o) => optionField(o, values, onChange)));
}
