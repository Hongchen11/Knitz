// Points the hero button at the right download for the visitor's system.
(() => {
  const ua = navigator.userAgent;
  const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
  // Phones and tablets keep the Windows default; Android also reports "Linux".
  let os = 'windows';
  if (/android|iphone|ipad/i.test(ua)) os = 'windows';
  else if (/mac/i.test(platform) || /Macintosh|Mac OS X/.test(ua)) os = 'mac';
  else if (/linux/i.test(platform) || /Linux|X11|CrOS/.test(ua)) os = 'linux';

  // Hero button
  let downloads = {};
  try {
    downloads = JSON.parse(document.getElementById('release-data').textContent) || {};
  } catch {
    downloads = {};
  }
  const hero = document.getElementById('hero-download');
  const choice = downloads[os];
  if (choice) {
    hero.href = choice.url;
    document.getElementById('hero-label').textContent = choice.label;
    document.getElementById('hero-meta').textContent = choice.meta;
  } else if (os === 'mac') {
    hero.href = '#download';
    document.getElementById('hero-label').textContent = 'See downloads';
    document.getElementById('hero-meta').textContent = 'Not yet available for macOS';
  }

})();

// Light and dark theme. Follows the system until the visitor picks one.
(() => {
  const root = document.documentElement;
  const button = document.getElementById('theme-toggle');
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const current = () => root.dataset.theme || (system.matches ? 'dark' : 'light');
  const sync = () => {
    const next = current() === 'dark' ? 'light' : 'dark';
    button.setAttribute('aria-label', `Switch to ${next} theme`);
    button.setAttribute('aria-pressed', String(current() === 'dark'));
    button.title = `Switch to ${next} theme`;
  };
  button.hidden = false;
  sync();
  system.addEventListener('change', sync);
  button.addEventListener('click', () => {
    root.dataset.theme = current() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('theme', root.dataset.theme); } catch {}
    sync();
  });
})();

// Mobile navigation. The links collapse into a menu below 860px.
(() => {
  const toggle = document.getElementById('nav-toggle');
  const nav = document.getElementById('primary-nav');
  const wide = window.matchMedia('(min-width: 860px)');
  if (!toggle || !nav) return;
  const setOpen = (open) => {
    nav.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };
  toggle.addEventListener('click', () => {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });
  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setOpen(false);
      toggle.focus();
    }
  });
  wide.addEventListener('change', (event) => {
    if (event.matches) setOpen(false);
  });
})();

// Copy a download checksum, with short feedback on the button.
(() => {
  const timers = new WeakMap();
  const labels = new WeakMap();
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('.copy-hash');
    if (!button) return;
    if (!labels.has(button)) labels.set(button, button.getAttribute('aria-label'));
    const label = labels.get(button);
    clearTimeout(timers.get(button));
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = 'Copied';
      button.setAttribute('aria-label', 'Copied');
    } catch {
      button.textContent = 'Copy failed';
      button.setAttribute('aria-label', 'Could not copy the checksum');
    }
    timers.set(button, setTimeout(() => {
      button.textContent = 'Copy';
      if (label !== null) button.setAttribute('aria-label', label);
      else button.removeAttribute('aria-label');
    }, 2000));
  });
})();
