export interface Field {
  label: string;
  kind: 'number' | 'select' | 'check' | 'text';
  get: () => unknown;
  set: (v: any) => void;
  options?: { value: string; label: string; group?: string }[];
  min?: number; max?: number; step?: number;
  hint?: string; // shown in a tooltip while the pointer is on the label
  warn?: boolean; // the hint is a warning: a ⚠ by the label says there is one
  show?: boolean;
  rebuild?: boolean; // re-render the whole sidebar after change
}

/** Setting hints: a tooltip by the setting's name while the pointer rests on it. */
const fieldTip = document.createElement('div');
fieldTip.className = 'tooltip field-tip';
fieldTip.hidden = true;
fieldTip.setAttribute('role', 'tooltip');
document.body.appendChild(fieldTip);
let tipLabel: HTMLElement | null = null, tipTimer = 0;
export function hideFieldTip() { clearTimeout(tipTimer); tipLabel = null; fieldTip.hidden = true; }
function showFieldTip(lab: HTMLElement) {
  if (lab.dataset.help) fieldTip.textContent = lab.dataset.help;
  else fieldTip.innerHTML = lab.dataset.tip ?? '';
  fieldTip.hidden = false;
  const r = lab.getBoundingClientRect(), w = fieldTip.offsetWidth, h = fieldTip.offsetHeight;
  fieldTip.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
  fieldTip.style.top = `${Math.max(8, r.bottom + 6 + h > innerHeight - 8 ? r.top - h - 6 : r.bottom + 6)}px`;
}
/** Shows each setting's hint while the pointer rests on its label in `sb`. */
export function initFieldTips(sb: HTMLElement) {
  sb.addEventListener('mouseover', (e) => {
    const lab = (e.target as HTMLElement).closest<HTMLElement>('.has-tip, [data-help]');
    if (lab === tipLabel) return;
    hideFieldTip();
    if (!lab) return;
    tipLabel = lab;
    tipTimer = window.setTimeout(() => showFieldTip(lab), 250);
  });
  sb.addEventListener('focusin', e => {
    const el = e.target as HTMLElement;
    const lab = el.closest<HTMLElement>('[data-help]') ?? (el.matches(':focus-visible') ? el.closest('.field')?.querySelector<HTMLElement>('.has-tip') : null);
    hideFieldTip();
    if (lab) { tipLabel = lab; showFieldTip(lab); }
  });
  sb.addEventListener('focusout', hideFieldTip);
  sb.addEventListener('click', e => {
    const lab = (e.target as HTMLElement).closest<HTMLElement>('[data-help]');
    if (lab) { hideFieldTip(); tipLabel = lab; showFieldTip(lab); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideFieldTip(); });
  document.addEventListener('pointerdown', e => { if (!sb.contains(e.target as Node)) hideFieldTip(); });
  sb.addEventListener('mouseleave', hideFieldTip);
  sb.addEventListener('scroll', hideFieldTip);
}

/** A collapsible sidebar section of fields; `onChange` runs after a field's value is set. */
export function formSection(title: string, fields: Field[], open = true, extra = '', onChange: (f: Field) => void = () => {}) {
  const d = document.createElement('details');
  d.className = 'section';
  d.open = open;
  d.innerHTML = `<summary>${title}</summary><div class="fields">${extra}</div>`;
  const body = d.querySelector('.fields')!;
  for (const f of fields) {
    if (f.show === false) continue;
    const row = document.createElement('div');
    row.className = `field${f.kind === 'check' ? ' check' : ''}${f.kind === 'select' ? ' choice' : ''}${f.kind === 'select' && (f.options?.length ?? 0) > 0 && f.label === '' ? ' wide' : ''}`;
    const id = `f-${Math.random().toString(36).slice(2, 9)}`;
    let input: HTMLInputElement | HTMLSelectElement;
    if (f.kind === 'select') {
      const sel = document.createElement('select');
      const groups = new Map<string, HTMLElement>();
      for (const o of f.options ?? []) {
        const opt = document.createElement('option');
        opt.value = o.value; opt.textContent = o.label;
        if (o.group) {
          let g = groups.get(o.group);
          if (!g) { g = document.createElement('optgroup'); (g as HTMLOptGroupElement).label = o.group; groups.set(o.group, g); sel.appendChild(g); }
          g.appendChild(opt);
        } else sel.appendChild(opt);
      }
      sel.value = String(f.get());
      const tip = () => { sel.title = sel.selectedOptions[0]?.textContent ?? ''; };
      tip();
      sel.addEventListener('change', tip);
      input = sel;
    } else {
      const inp = document.createElement('input');
      inp.type = f.kind === 'check' ? 'checkbox' : f.kind === 'number' ? 'number' : 'text';
      if (f.kind === 'number') {
        inp.autocomplete = 'off';
        inp.setAttribute('data-lpignore', 'true');
      }
      if (f.kind === 'check') inp.checked = !!f.get();
      else inp.value = String(f.get());
      if (f.min !== undefined) inp.min = String(f.min);
      if (f.max !== undefined) inp.max = String(f.max);
      if (f.step !== undefined) inp.step = String(f.step);
      input = inp;
    }
    input.id = id;
    input.dataset.setting = title + '/' + f.label;
    row.innerHTML = `<label for="${id}">${f.label}${f.hint && f.warn ? ' <span class="tip-warn" aria-hidden="true">⚠</span>' : ''}</label>`;
    // Move a trailing unit beside the value, retaining the complete accessible label.
    // Leave qualifiers such as "(mm, 0 = auto)" intact.
    const unit = f.kind === 'number' && f.label.match(/ \((mm|%|°C|s|min|mm\/min|MPa|N|mW\/cm²)\)$/);
    if (unit) {
      const label = row.querySelector('label')!;
      label.innerHTML = label.innerHTML.replace(unit[0], `<span class="sr-only">${unit[0]}</span>`);
      const editor = document.createElement('span');
      editor.className = 'measurement';
      editor.innerHTML = `<span aria-hidden="true">${unit[1]}</span>`;
      editor.prepend(input);
      row.appendChild(editor);
    } else row.appendChild(input);
    if (f.hint) {
      const lab = row.querySelector('label')!;
      lab.classList.add('has-tip');
      if (!f.warn) lab.insertAdjacentHTML('beforeend', '<span class="hint-icon" aria-hidden="true">?</span>');
      lab.dataset.tip = f.hint;
      row.insertAdjacentHTML('beforeend', `<span class="sr-only" id="${id}-tip">${f.hint}</span>`);
      input.setAttribute('aria-describedby', `${id}-tip`);
    }
    input.addEventListener('change', () => {
      let v: unknown;
      if (input instanceof HTMLInputElement && input.type === 'checkbox') v = input.checked;
      else if (input instanceof HTMLInputElement && input.type === 'number') {
        v = parseFloat(input.value);
        if (!Number.isFinite(v as number)) { input.value = String(f.get()); return; }
        if (f.min !== undefined) v = Math.max(f.min, v as number);
        if (f.max !== undefined) v = Math.min(f.max, v as number);
        input.value = String(v);
      } else v = input.value;
      f.set(v);
      onChange(f);
    });
    body.appendChild(row);
  }
  return d;
}
