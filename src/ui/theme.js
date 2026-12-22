'use strict';
(() => {
  const KEY = 'knitz-theme-v1';
  const blank = () => ({ vars: {}, rules: {}, font: '', scale: 100, css: '' });
  const normalize = (t) => Object.assign(blank(), t && typeof t === 'object' ? t : {});
  let theme = blank();
  try { theme = normalize(JSON.parse(localStorage.getItem(KEY))); } catch (_) {}

  const style = document.createElement('style');
  style.id = 'knitz-theme';
  document.head.appendChild(style);

  // Every stylesheet rule, including those nested in @media
  function allRules(list, out = []) {
    for (const r of list) {
      if (r.selectorText) out.push(r);
      else if (r.cssRules) allRules(r.cssRules, out);
    }
    return out;
  }
  const sheetRules = () => [...document.styleSheets].filter((s) => s.ownerNode !== style).flatMap((s) => allRules(s.cssRules));

  function build() {
    const out = [];
    const scale = Number(theme.scale) / 100;
    if (scale && scale !== 1) {
      for (const r of sheetRules()) {
        const m = /^([\d.]+)px$/.exec(r.style.fontSize);
        if (m) out.push(`${r.selectorText}{font-size:${(m[1] * scale).toFixed(2)}px !important}`);
      }
    }
    const vars = Object.entries(theme.vars).map(([k, v]) => `${k}:${v} !important;`).join('');
    if (vars) out.push(`:root{${vars}}`);
    if (theme.font) out.push(`body, body *:not(code):not(pre):not(pre *){font-family:${theme.font} !important}`);
    for (const [sel, props] of Object.entries(theme.rules)) {
      const body = Object.entries(props).map(([k, v]) => `${k}:${v} !important;`).join('');
      if (body) out.push(`${sel}{${body}}`);
    }
    out.push(theme.css);
    return out.join('\n');
  }
  function apply() {
    style.textContent = build();
    try { localStorage.setItem(KEY, JSON.stringify(theme)); } catch (_) {}
  }
  apply();

  const ELEMENTS = {
    'Whole app': 'body',
    'Sidebar': '#sidebar',
    'Sidebar buttons': '#sidebar .sidebar-rail-btn',
    'Sidebar tabs': '#sidebar .sidebar-mode-tab',
    'Settings button': '#sidebar #btn-open-settings',
    'AI provider cards': '.provider-card',
    'Provider names': '.provider-name',
    'Top bar': '#topbar',
    'Dialogs': '.modal-card',
    'Dialog titles': '.modal-header h2',
    'Buttons': '.banner-btn',
    'Primary buttons': '.banner-btn.primary',
    'Text inputs': 'input[type="text"], textarea, select',
    'Badge: provider': '.provider-badge',
    'Badge: top usage': '.top-usage-badge',
    'Badge: count': '.count-chip',
    'Badge: agent activity': '.agent-activity-badge',
    'Badge: project': '.top-project-badge',
    'Badge: file': '.md-file-badge'
  };
  const PROPS = ['color', 'background', 'border-color', 'border-width', 'border-style', 'border-radius', 'font-family', 'font-size', 'font-weight', 'letter-spacing', 'text-transform', 'padding', 'margin', 'width', 'height', 'box-shadow', 'opacity'];
  const HINTS = { 'font-size': '14px', 'border-width': '1px', 'border-style': 'solid', 'border-radius': '999px', padding: '2px 8px', 'box-shadow': '0 2px 8px #0006' };

  const host = document.getElementById('theme-editor');
  if (!host) return;
  const el = (tag, attrs = {}, ...kids) => {
    const n = Object.assign(document.createElement(tag), attrs);
    n.append(...kids);
    return n;
  };
  const row = (label, ...controls) => el('label', { className: 'theme-row' }, el('span', { textContent: label }), ...controls);
  const section = (title, ...kids) => el('details', {}, el('summary', { textContent: title }), ...kids);
  const button = (text, onclick) => el('button', { type: 'button', className: 'banner-btn', textContent: text, onclick });

  // Text field, plus a color swatch for color values
  function field(label, value, onChange, isColor, hint) {
    const text = el('input', { type: 'text', value: value || '', placeholder: hint || 'default' });
    const controls = [text];
    text.oninput = () => onChange(text.value.trim());
    if (isColor) {
      const pick = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000' });
      pick.oninput = () => { text.value = pick.value; onChange(pick.value); };
      controls.unshift(pick);
    }
    return row(label, ...controls);
  }
  const setKey = (obj, k, v) => { if (v) obj[k] = v; else delete obj[k]; apply(); };

  let selected = 'body';
  let state = '';
  const open = new Set();

  const dlg = el('dialog', { className: 'theme-dialog' });
  const body = el('div', { className: 'theme-editor theme-body' });
  const tabs = el('div', { className: 'theme-tabs' });
  dlg.append(el('div', { className: 'theme-head' }, el('h3', { textContent: 'Appearance' }), button('Done', () => dlg.close())), tabs, body);
  document.body.append(dlg);
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') e.stopPropagation(); });
  host.replaceChildren(el('h3', { textContent: 'Theme' }), button('Customize appearance...', () => { render(); dlg.showModal(); }));
  let tab = 'Colors';
  let token = '--accent';
  const NAMES = { '--accent': 'Highlight', '--bg-surface': 'Panels', '--bg-surface-hover': 'Hover', '--bg-surface-active': 'Selected', '--text-primary': 'Main text', '--text-muted': 'Faded text', '--border-default': 'Borders', '--border-subtle': 'Soft borders' };
  const nice = (n) => NAMES[n] || n.slice(2).split('-').join(' ');
  const ctx = document.createElement('canvas').getContext('2d');
  const hex2 = (n) => Math.round(n).toString(16).padStart(2, '0');
  function parseColor(c) {
    ctx.fillStyle = '#000000';
    ctx.fillStyle = c;
    const s = ctx.fillStyle;
    if (s[0] === '#') return { hex: s, alpha: '' };
    const p = s.slice(s.indexOf('(') + 1, -1).split(',').map(Number);
    return { hex: '#' + p.slice(0, 3).map(hex2).join(''), alpha: p[3] < 1 ? hex2(p[3] * 255) : '' };
  }
  function toHsv(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const v = Math.max(r, g, b), d = v - Math.min(r, g, b);
    const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: v ? d / v : 0, v };
  }
  function toHex({ h, s, v }) {
    return '#' + [5, 3, 1].map((n) => { const k = (n + h / 60) % 6; return hex2(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))); }).join('');
  }

  function colorStudio(names) {
    const computed = getComputedStyle(document.documentElement);
    const read = (n) => computed.getPropertyValue(n).trim();
    const list = names.filter((n) => ['#', 'rgb', 'hsl'].some((p) => read(n).startsWith(p)));
    list.sort((a, b) => Number(!NAMES[a]) - Number(!NAMES[b]));
    if (!list.includes(token)) token = list[0];
    if (!token) return el('p', { textContent: 'No editable colors found.' });
    const start = parseColor(read(token));
    let hsv = toHsv(start.hex);
    const shade = el('div', { className: 'theme-shade' });
    const knob = el('div', { className: 'theme-knob' });
    const wheel = el('div', { className: 'theme-wheel' }, shade, knob);
    const bright = el('input', { type: 'range', min: '0', max: '100', value: Math.round(hsv.v * 100) });
    const hex = el('input', { type: 'text', value: start.hex, maxLength: 7 });
    const chips = list.map((n) => {
      const dot = el('i');
      dot.style.background = read(n);
      const chip = el('button', { type: 'button', className: 'theme-chip' + (n === token ? ' on' : ''), onclick: () => { token = n; render(); } }, dot, el('span', { textContent: nice(n) }));
      return { n, dot, chip };
    });
    const dot = chips.find((c) => c.n === token).dot;
    const paint = () => {
      const a = hsv.h * Math.PI / 180;
      knob.style.left = (50 + 50 * hsv.s * Math.sin(a)) + '%';
      knob.style.top = (50 - 50 * hsv.s * Math.cos(a)) + '%';
      knob.style.background = toHex(hsv);
      shade.style.opacity = 1 - hsv.v;
    };
    const commit = (value) => { setKey(theme.vars, token, value + start.alpha); dot.style.background = value + start.alpha; };
    const change = () => { paint(); hex.value = toHex(hsv); commit(hex.value); };
    const drag = (e) => {
      const r = wheel.getBoundingClientRect();
      const x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
      hsv.h = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
      hsv.s = Math.min(1, Math.hypot(x, y) / (r.width / 2));
      if (hsv.v < 0.15) { hsv.v = 1; bright.value = 100; }
      change();
    };
    wheel.onpointerdown = (e) => { wheel.setPointerCapture(e.pointerId); drag(e); };
    wheel.onpointermove = (e) => { if (wheel.hasPointerCapture(e.pointerId)) drag(e); };
    bright.oninput = () => { hsv.v = bright.value / 100; change(); };
    hex.onchange = () => {
      if (!CSS.supports('color', hex.value)) return;
      const c = parseColor(hex.value).hex;
      hsv = toHsv(c); bright.value = Math.round(hsv.v * 100); hex.value = c; paint(); commit(c);
    };
    paint();
    return el('div', { className: 'theme-studio' },
      el('div', { className: 'theme-chips' }, ...chips.map((c) => c.chip)),
      el('div', { className: 'theme-picker' }, el('b', { textContent: nice(token) }), wheel, row('Brightness', bright), row('Hex', hex),
        button('Restore default', () => { setKey(theme.vars, token, ''); render(); })));
  }

  function render() {
    const fonts = [['Default', ''], ['Segoe UI', 'Segoe UI, sans-serif'], ['Arial', 'Arial, sans-serif'], ['Verdana', 'Verdana, sans-serif'], ['Georgia', 'Georgia, serif'], ['Consolas', 'Consolas, monospace']];
    if (theme.font && !fonts.some((f) => f[1] === theme.font)) fonts.push(['Custom', theme.font]);
    const font = el('select', {}, ...fonts.map(([textContent, value]) => el('option', { textContent, value })));
    font.value = theme.font;
    font.onchange = () => { theme.font = font.value; apply(); };
    const size = el('input', { type: 'range', min: '70', max: '160', step: '5', value: theme.scale });
    const sizeText = el('b', { textContent: theme.scale + '%' });
    size.oninput = () => { theme.scale = Number(size.value); sizeText.textContent = size.value + '%'; apply(); };

    const names = new Set();
    for (const r of sheetRules()) {
      if (!r.selectorText.includes(':root')) continue;
      for (const p of r.style) if (p.startsWith('--')) names.add(p);
    }
    const options = Object.entries(ELEMENTS).map(([label, value]) => el('option', { textContent: label, value }));
    if (!Object.values(ELEMENTS).includes(selected)) options.push(el('option', { textContent: 'Picked: ' + selected, value: selected }));
    const list = el('select', {}, ...options);
    list.value = selected;
    list.onchange = () => { selected = list.value; render(); };
    const hover = el('input', { type: 'checkbox', checked: state === ':hover' });
    hover.onchange = () => { state = hover.checked ? ':hover' : ''; render(); };
    const target = selected.split(',').map((s) => s.trim() + state).join(', ');
    const current = theme.rules[target] || {};
    const props = PROPS.map((p) => field(p, current[p], (v) => {
      const rule = theme.rules[target] || (theme.rules[target] = {});
      setKey(rule, p, v);
    }, /color|background/.test(p), HINTS[p]));

    const custom = el('textarea', { rows: 6, value: theme.css, placeholder: '.any-selector { color: red !important; }' });
    custom.oninput = () => { theme.css = custom.value; apply(); };
    const json = el('textarea', { rows: 4, placeholder: 'Theme JSON' });

    const pages = {
      Colors: [colorStudio([...names].sort())],
      Text: [row('Font', font), row('Text size', size, sizeText)],
      Advanced: [
        section('Elements and badges', row('Element', list, button('Pick on screen', pick)), row('Style hover state', hover), ...props),
        section('Custom CSS', custom),
        section('Export / import', json,
          button('Export', () => { json.value = JSON.stringify(theme); json.select(); }),
          button('Import', () => {
            try { theme = normalize(JSON.parse(json.value)); apply(); render(); }
            catch (_) { json.value = 'Invalid theme JSON'; }
          }))
      ]
    };
    if (tab === 'Advanced') pages.Advanced.forEach((s, i) => {
      s.open = open.has(i);
      s.ontoggle = () => (s.open ? open.add(i) : open.delete(i));
    });
    tabs.replaceChildren(...Object.keys(pages).map((name) => el('button', { type: 'button', className: name === tab ? 'on' : '', textContent: name, onclick: () => { tab = name; render(); } })));
    body.replaceChildren(...pages[tab], button('Reset everything', reset), el('p', { textContent: 'Changes save instantly. Ctrl+Alt+R resets the theme.' }));
  }
  function reset() { theme = blank(); apply(); render(); }

  function selectorFor(node) {
    if (node.id) return '#' + CSS.escape(node.id);
    const classes = [...node.classList].filter((c) => !/^(active|hidden|open|collapsed|selected)$/.test(c));
    if (classes.length) return classes.map((c) => '.' + CSS.escape(c)).join('');
    const parent = node.parentElement;
    return parent && parent !== document.body ? `${selectorFor(parent)} > ${node.localName}` : node.localName;
  }

  function pick() {
    const modal = document.getElementById('modal-settings');
    const parent = modal.parentElement;
    const hidden = parent && parent !== document.body ? parent : modal;
    hidden.style.visibility = 'hidden';
    dlg.close();
    const events = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'keydown'];
    const handle = (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type !== 'click' && !(e.type === 'keydown' && e.key === 'Escape')) return;
      if (e.type === 'click') {
        const hit = document.elementsFromPoint(e.clientX, e.clientY)
          .find((n) => !n.contains(modal) && !modal.contains(n) && !/backdrop|overlay/i.test(n.id + ' ' + n.getAttribute('class')));
        if (hit) selected = selectorFor(hit.closest('svg') ? hit.closest('svg').parentElement : hit);
      }
      events.forEach((t) => window.removeEventListener(t, handle, true));
      hidden.style.visibility = '';
      dlg.showModal();
      tab = 'Advanced';
      open.add(0);
      render();
    };
    events.forEach((t) => window.addEventListener(t, handle, true));
  }

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'r') reset();
  });
  render();
})();
