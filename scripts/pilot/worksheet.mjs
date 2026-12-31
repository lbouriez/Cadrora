// A standalone facilitator document. Rendering uses text nodes exclusively.
// The generated file has no application session, storage or network access.
export function worksheet(model, translations) {
  const root = document.querySelector('main');
  let language = 'fr';
  let rows = model.blank();
  let selected = 0;
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = 'application/json,.json';
  const create = (parent, tag, text = '', css = '') => {
    const item = document.createElement(tag);
    item.className = css;
    item.textContent = text;
    parent.append(item);
    return item;
  };
  const action = (parent, label, handler, css) => {
    const button = create(parent, 'button', label, css);
    button.type = 'button';
    button.addEventListener('click', handler);
    return button;
  };
  function save() {
    const strings = translations[language];
    if (!model.accept(rows)) {
      root.querySelector('[role=status]').textContent = strings.invalid;
      return;
    }
    const value = { format: model.format, rows };
    const blob = new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = create(root, 'a');
    a.href = url;
    a.download = 'cadrora-pilot.json';
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2_000);
    root.querySelector('[role=status]').textContent = strings.saved;
  }
  file.addEventListener('change', async () => {
    const strings = translations[language];
    const source = file.files?.[0];
    if (!source) return;
    try {
      if (source.size > 32_768) throw new Error();
      const data = JSON.parse(await source.text());
      const restored = model.restore(data);
      if (!restored) throw new Error();
      rows = restored;
      selected = Math.max(0, rows.findIndex((row) => !model.complete(row)));
      render();
      root.querySelector('[role=status]').textContent = strings.loaded;
    } catch {
      root.querySelector('[role=status]').textContent = strings.error;
    } finally { file.value = ''; }
  });

  function render(focus) {
    document.documentElement.lang = language;
    const t = translations[language];
    document.title = t.caption;
    root.replaceChildren();
    const header = create(root, 'header');
    create(header, 'b', t.caption, 'overline');
    const toggle = action(header, language === 'en' ? 'FR' : 'EN', () => {
      language = language === 'en' ? 'fr' : 'en';
      render('language');
    });
    toggle.title = t.reset;
    toggle.id = 'language';
    create(root, 'h1', t.title);
    create(root, 'p', t.lead, 'lead');
    const actions = create(root, 'div', '', 'actions');
    action(actions, t.save, save, 'primary');
    action(actions, t.read, () => file.click());
    action(actions, t.print, () => window.print());
    create(root, 'p', '', 'status').setAttribute('role', 'status');

    const container = create(root, 'div', '', 'layout');
    const work = create(container, 'div', '', 'work');
    const studies = create(work, 'nav');
    const letters = ['A', 'B', 'C', 'D', 'E'];
    const tabs = rows.map((_, index) => {
      const tab = action(studies, letters[index], () => { selected = index; render('tab-' + index); });
      tab.setAttribute('aria-pressed', String(selected === index));
      tab.id = 'tab-' + index;
      return tab;
    });
    const title = create(work, 'h2', t.studio + ' ' + letters[selected]);
    const warning = create(work, 'p', '', 'review');
    warning.setAttribute('role', 'alert');
    const summary = create(container, 'aside');
    const update = () => {
      rows.forEach((row, index) => {
        const done = model.complete(row);
        tabs[index].textContent = letters[index] + (done ? ' ✓' : '');
        tabs[index].setAttribute('aria-label', t.studio + ' ' + letters[index] + ' · ' + (done ? t.done : t.empty));
      });
      title.textContent = t.studio + ' ' + letters[selected] + (model.complete(rows[selected]) ? ' · ' + t.done : '');
      const stopped = rows[selected].privacyStop === 'yes';
      const link = work.querySelector('[name=verified]');
      link.disabled = stopped;
      link.value = rows[selected].verified;
      warning.textContent = stopped ? t.stopMessage : '';
      warning.hidden = !stopped;
      summary.replaceChildren();
      const value = model.count(rows);
      create(summary, 'h2', t.result);
      const results = create(summary, 'dl');
      for (const [metric, name] of Object.entries(t.metrics)) {
        const group = create(results, 'div');
        create(group, 'dt', name);
        const time = ['median', 'waiting'].includes(metric);
        const number = value[metric] === null ? '—' : value[metric] + (time ? ' s' : '');
        const denominator = metric === 'recall' ? value.exposures
          : ['guide', 'openedGallery', 'photographer', 'prerequisites'].includes(metric) ? value.demos : value.completed;
        const sampleSize = ['completed', 'exposures', 'demos'].includes(metric);
        const display = create(group, 'dd', sampleSize ? number + ' / 5' : denominator ? number : '—');
        if (metric === 'privacyStops' && value.privacyStops) display.textContent = String(value.privacyStops);
        display.dataset.metric = metric;
        if (metric === 'recall' || metric === 'verified') {
          const result = metric === 'recall' ? value.comprehension : value.autonomy;
          create(group, 'span', t[result], result);
        }
      }
      create(summary, 'p', t.summary);
      create(summary, 'p', t.privacy, 'privacy');
    };

    for (const [section, fields] of model.sectionsByName) {
      const card = create(work, 'fieldset');
      create(card, 'legend', t[section]);
      create(card, 'p', t[section + 'Text']);
      if (section === 'observation' && rows[selected].previousHelp) {
        create(card, 'p', t.previousHelp + ' · ' + t.options[rows[selected].previousHelp], 'privacy');
      }
      const grid = create(card, 'div', '', 'grid');
      for (const [key, range] of Object.entries(fields)) {
        const label = create(grid, 'label', t[key]);
        const numeric = typeof range[0] === 'number';
        const input = create(label, numeric ? 'input' : 'select');
        input.name = key;
        if (numeric) {
          input.type = 'number';
          input.min = String(range[0]);
          input.max = String(range[1]);
          input.step = '1';
          input.inputMode = 'numeric';
        } else {
          create(input, 'option', t.empty).value = '';
          for (const option of range) create(input, 'option', t.options[option]).value = option;
        }
        input.value = rows[selected][key];
        input.addEventListener('input', () => {
          rows[selected][key] = input.value;
          if (key === 'privacyStop' && input.value === 'yes') {
            rows[selected].verified = 'no';
            for (const field of ['configured', 'ownerChoices', 'fourth', 'withdrawn', 'followupHelp']) {
              const control = work.querySelector('[name=' + field + ']');
              if (!control.value) control.value = rows[selected][field] = 'unobserved';
            }
          }
          input.setAttribute('aria-invalid', String(numeric && !!input.value && (!input.validity.valid || !/^(0|[1-9]\d*)$/u.test(input.value))));
          root.querySelector('[role=status]').textContent = '';
          update();
          if (key === 'privacyStop' && input.value === 'yes') warning.scrollIntoView({ block: 'center' });
        });
      }
    }
    update();
    if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
  }
  render();
}
