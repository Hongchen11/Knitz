// Drag to reorder the icons on the left rail. The order is remembered on this computer.
(() => {
  const KEY = 'knitz.railOrder';
  const tabs = Array.from(document.querySelectorAll('.sidebar-rail .sidebar-mode-tab'));
  if (tabs.length < 2) return;
  const list = tabs[0].parentNode;
  const current = () => Array.from(list.querySelectorAll('.sidebar-mode-tab'));
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(current().map((t) => t.id))); } catch (_) {}
  };

  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (Array.isArray(saved) && saved.length) {
      const rank = (t) => (saved.indexOf(t.id) === -1 ? saved.length : saved.indexOf(t.id));
      current().sort((a, b) => rank(a) - rank(b)).forEach((t) => list.appendChild(t));
    }
  } catch (_) {}

  let dragged = null;
  tabs.forEach((tab) => {
    tab.draggable = true;
    tab.addEventListener('dragstart', (e) => {
      dragged = tab;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', tab.id);
      tab.classList.add('rail-dragging');
    });
    tab.addEventListener('dragover', (e) => {
      if (!dragged) return;
      e.preventDefault();
      if (dragged === tab) return;
      const box = tab.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
      list.insertBefore(dragged, after ? tab.nextSibling : tab);
    });
    tab.addEventListener('drop', (e) => e.preventDefault());
    tab.addEventListener('dragend', () => {
      tab.classList.remove('rail-dragging');
      dragged = null;
      save();
    });
  });
})();