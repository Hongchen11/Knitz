'use strict';

// Picking a result only fills the form, so the user reviews the command before adding it.
(() => {
  const byId = (id) => document.getElementById(id);
  const query = byId('mcp-search');
  const results = byId('mcp-results');
  const status = (text) => { byId('mcp-status').textContent = text; };
  const browseStatus = (text) => { byId('mcp-browse-status').textContent = text; };
  const tabs = [...document.querySelectorAll('#modal-mcp [role="tab"]')];
  const TOOL_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-3-3z"/></svg>';
  let latest = 0;

  function selectTab(selected) {
    for (const tab of tabs) {
      const active = tab === selected;
      tab.setAttribute('aria-selected', String(active));
      byId(tab.getAttribute('aria-controls')).hidden = !active;
    }
  }

  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function pick(entry) {
    byId('mcp-cancel').click();
    selectTab(byId('mcp-tab-custom'));
    byId('mcp-name').value = entry.id;
    byId('mcp-command').value = entry.command;
    byId('mcp-args').value = entry.args.join('\n');
    byId('mcp-env').value = entry.requiredEnv.map((name) => `${name}=`).join('\n');
    const form = document.querySelector('.mcp-custom');
    form.open = true;
    form.scrollIntoView({ block: 'nearest' });
    const needs = entry.requiredEnv.length ? ` Fill in: ${entry.requiredEnv.join(', ')}.` : '';
    const optional = entry.optionalEnv.length ? ` Optional: ${entry.optionalEnv.join(', ')}.` : '';
    const runner = entry.command === 'uvx' ? ' Needs uv installed.' : '';
    status(`Check the details below, then click Add tool.${needs}${optional}${runner}${entry.signIn ? ' It may open your browser to sign in.' : ''}`);
  }

  function card(entry) {
    const item = element('div', 'mcp-card');
    const icon = element('span', 'mcp-card-icon');
    if (entry.icon) {
      const image = element('img');
      image.src = entry.icon;
      image.alt = '';
      icon.append(image);
    } else icon.innerHTML = TOOL_ICON;
    const info = element('div', 'mcp-card-info');
    const title = element('div', 'mcp-card-title');
    const name = element('strong', '', entry.title);
    name.title = entry.fullName;
    title.append(name);
    info.append(title, element('p', '', entry.description || 'No description.'), element('small', '', entry.fullName));
    const add = element('button', 'banner-btn mcp-icon-btn');
    add.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
    add.title = 'Review and add';
    add.setAttribute('aria-label', `Review and add ${entry.title}`);
    add.type = 'button';
    add.addEventListener('click', () => pick(entry));
    item.append(icon, info, add);
    return item;
  }

  async function search() {
    const request = ++latest;
    browseStatus('Searching...');
    results.replaceChildren(...[0, 1, 2].map(() => element('div', 'mcp-skeleton')));
    let res;
    try {
      res = await window.knitz.mcpBrowse(query.value);
    } catch (err) {
      res = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (request !== latest) return;
    if (!res.ok) {
      results.replaceChildren();
      return browseStatus(res.error);
    }
    browseStatus(res.results.length ? '' : 'No installable tools found. Try another word.');
    results.replaceChildren(...res.results.map(card));
  }

  tabs.forEach((tab) => tab.addEventListener('click', () => {
    selectTab(tab);
    if (tab.id === 'mcp-tab-browse' && !results.childElementCount) search();
  }));
  byId('btn-agent-top-mcp').addEventListener('click', () => selectTab(byId('mcp-tab-yours')));
  byId('mcp-search-btn').addEventListener('click', search);
  query.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
})();
