// src/popup/popup.js
import { ICON_EMOJI } from '../core/constants.js';

const api = typeof browser !== 'undefined' ? browser : chrome;

const listEl = document.getElementById('containers-list');
const activeTabStatusEl = document.getElementById('active-tab-status');
const btnOptions = document.getElementById('btn-options');
const btnShowCreate = document.getElementById('btn-show-create');
const btnCancelCreate = document.getElementById('btn-cancel-create');
const formCreateContainer = document.getElementById('create-form-container');
const formCreate = document.getElementById('form-create');
const inputCreateName = document.getElementById('create-name');
const selectCreateColor = document.getElementById('create-color');
const selectCreateIcon = document.getElementById('create-icon');
const btnMoveTab = document.getElementById('btn-move-tab');
const btnReopenSite = document.getElementById('btn-reopen-site');
const actionModal = document.getElementById('action-modal');
const modalTitle = document.getElementById('modal-title');
const modalSubtitle = document.getElementById('modal-subtitle');
const modalClose = document.getElementById('modal-close');
const modalContainerList = document.getElementById('modal-container-list');
const createError = document.getElementById('create-error');

let currentTab = null;
let currentContainerId = null;
let containers = [];

const COLORS = ['blue', 'cyan', 'green', 'yellow', 'orange', 'red', 'pink', 'purple', 'grey'];
const ICONS = ['briefcase', 'cart', 'dollar', 'fingerprint', 'gift', 'vacation', 'tree', 'circle'];

const colorSwatchesEl = document.getElementById('color-swatches');
const iconSwatchesEl = document.getElementById('icon-swatches');

let selectedColor = 'blue';
let selectedIcon = 'briefcase';

function initSwatches() {
  if (colorSwatchesEl) {
    colorSwatchesEl.textContent = '';
    for (const c of COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-swatch-btn' + (c === selectedColor ? ' active' : '');
      btn.style.backgroundColor = COLOR_MAP[c];
      btn.title = c.charAt(0).toUpperCase() + c.slice(1);
      btn.addEventListener('click', () => {
        selectedColor = c;
        if (selectCreateColor) selectCreateColor.value = c;
        document.querySelectorAll('.color-swatch-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      colorSwatchesEl.appendChild(btn);
    }
  }

  if (iconSwatchesEl) {
    iconSwatchesEl.textContent = '';
    for (const ic of ICONS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-swatch-btn' + (ic === selectedIcon ? ' active' : '');
      btn.textContent = ICON_EMOJI[ic] || '⚪';
      btn.title = ic;
      btn.addEventListener('click', () => {
        selectedIcon = ic;
        if (selectCreateIcon) selectCreateIcon.value = ic;
        document.querySelectorAll('.icon-swatch-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      iconSwatchesEl.appendChild(btn);
    }
  }
}

const COLOR_MAP = {
  blue: '#3b82f6',
  cyan: '#06b6d4',
  green: '#10b981',
  yellow: '#f59e0b',
  orange: '#f97316',
  red: '#ef4444',
  pink: '#ec4899',
  purple: '#8b5cf6',
  grey: '#6b7280',
};

async function send(type, payload = {}) {
  return await api.runtime.sendMessage({ type, ...payload });
}

async function refresh() {
  // 1. Get active tab
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  currentTab = tab || null;

  // 2. Get container of active tab
  if (currentTab) {
    const infoRes = await send('tab.info', { tabId: currentTab.id });
    currentContainerId = infoRes?.ok ? infoRes.data?.containerId : null;
  }

  // 3. Get all containers with tab counts
  const listRes = await send('containers.list');
  containers = listRes?.ok ? listRes.data?.containers || [] : [];

  render();
}

function render() {
  // Active Tab section
  activeTabStatusEl.textContent = '';
  const dot = document.createElement('span');
  dot.className = 'status-dot';
  const text = document.createElement('span');
  text.className = 'status-text';

  if (currentContainerId) {
    const currentContainer = containers.find((c) => c.id === currentContainerId);
    if (currentContainer) {
      dot.style.backgroundColor = COLOR_MAP[currentContainer.color] || '#3b82f6';
      text.textContent = `${ICON_EMOJI[currentContainer.icon] || '⚪'} ${currentContainer.name}`;
      btnMoveTab.disabled = false;
    } else {
      text.textContent = 'Unassigned Container';
      btnMoveTab.disabled = true;
    }
  } else {
    text.textContent = 'Default (No container)';
    btnMoveTab.disabled = true;
  }
  activeTabStatusEl.appendChild(dot);
  activeTabStatusEl.appendChild(text);

  // Containers List
  listEl.textContent = '';
  if (containers.length === 0) {
    const emptyLi = document.createElement('li');
    emptyLi.className = 'empty-state';
    emptyLi.textContent = 'No containers yet. Click "+ New" to add one.';
    listEl.appendChild(emptyLi);
    return;
  }

  for (const c of containers) {
    const li = document.createElement('li');
    li.className = 'container-row';
    li.setAttribute('role', 'button');
    li.tabIndex = 0;

    const left = document.createElement('div');
    left.className = 'row-left';

    const itemDot = document.createElement('span');
    itemDot.className = 'color-dot';
    itemDot.style.backgroundColor = COLOR_MAP[c.color] || '#3b82f6';

    const iconSpan = document.createElement('span');
    iconSpan.className = 'row-icon';
    iconSpan.textContent = ICON_EMOJI[c.icon] || '⚪';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'row-name';
    nameSpan.textContent = c.name; // R6: strictly textContent

    left.appendChild(itemDot);
    left.appendChild(iconSpan);
    left.appendChild(nameSpan);

    const right = document.createElement('div');
    right.className = 'row-right';

    if (c.tabCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'tab-chip';
      badge.textContent = `${c.tabCount}`;
      right.appendChild(badge);
    }

    const openPill = document.createElement('span');
    openPill.className = 'open-pill';
    openPill.textContent = '+';
    openPill.title = 'Open tab';
    right.appendChild(openPill);

    li.appendChild(left);
    li.appendChild(right);

    const onOpen = async () => {
      await send('tab.open', { containerId: c.id });
      window.close();
    };

    li.addEventListener('click', onOpen);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onOpen();
      }
    });

    listEl.appendChild(li);
  }
}

// Event Listeners
btnOptions.addEventListener('click', () => {
  if (api.runtime.openOptionsPage) {
    api.runtime.openOptionsPage();
  } else {
    window.open(api.runtime.getURL('options/options.html'));
  }
});

btnShowCreate.addEventListener('click', () => {
  formCreateContainer.classList.remove('hidden');
  initSwatches();
  inputCreateName.focus();
});

btnCancelCreate.addEventListener('click', () => {
  formCreateContainer.classList.add('hidden');
  formCreate.reset();
  if (createError) createError.textContent = '';
});

formCreate.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (createError) createError.textContent = '';
  const name = inputCreateName.value.trim();
  const color = selectedColor || (selectCreateColor ? selectCreateColor.value : 'blue');
  const icon = selectedIcon || (selectCreateIcon ? selectCreateIcon.value : 'briefcase');
  if (!name) return;

  const res = await send('containers.create', { name, color, icon });
  if (res?.ok) {
    formCreate.reset();
    formCreateContainer.classList.add('hidden');
    if (createError) createError.textContent = '';
    await refresh();
  } else {
    if (createError) {
      createError.textContent = res?.error?.message || 'Failed to create container';
    }
  }
});

// In-Popup Container Picker Modal (Clean replacement for native browser prompt)
function showContainerPicker({ title, subtitle, items, onSelect }) {
  if (!actionModal) return;
  modalTitle.textContent = title;
  modalSubtitle.textContent = subtitle;
  modalContainerList.textContent = '';

  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'modal-item-btn';

    if (item.color) {
      const dot = document.createElement('span');
      dot.className = 'modal-dot';
      dot.style.background = COLOR_MAP[item.color] || item.color;
      btn.appendChild(dot);
    }

    if (item.icon) {
      const ic = document.createElement('span');
      ic.className = 'modal-icon';
      ic.textContent = ICON_EMOJI[item.icon] || '⚪';
      btn.appendChild(ic);
    }

    const nameSpan = document.createElement('span');
    nameSpan.textContent = item.name;
    btn.appendChild(nameSpan);

    btn.addEventListener('click', () => {
      hideModal();
      onSelect(item);
    });

    modalContainerList.appendChild(btn);
  }

  actionModal.classList.remove('hidden');
}

function hideModal() {
  if (actionModal) {
    actionModal.classList.add('hidden');
  }
}

if (modalClose) {
  modalClose.addEventListener('click', hideModal);
}
if (actionModal) {
  actionModal.addEventListener('click', (e) => {
    if (e.target === actionModal) hideModal();
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && actionModal && !actionModal.classList.contains('hidden')) {
    hideModal();
  }
});

btnMoveTab.addEventListener('click', () => {
  if (!currentTab) return;
  const targets = containers.filter((c) => c.id !== currentContainerId);

  const items = [
    {
      id: null,
      name: 'Default (No Container)',
      color: 'grey',
      icon: 'circle',
    },
    ...targets,
  ];

  showContainerPicker({
    title: 'Move Tab to Container',
    subtitle: 'Select destination container for this tab:',
    items,
    onSelect: async (selected) => {
      await send('tab.move', { tabId: currentTab.id, containerId: selected.id });
      window.close();
    },
  });
});

btnReopenSite.addEventListener('click', () => {
  if (!currentTab || !currentTab.url) return;
  if (containers.length === 0) return;

  let host = '';
  try {
    host = new URL(currentTab.url).hostname;
  } catch {
    host = currentTab.url;
  }

  showContainerPicker({
    title: 'Open in Container',
    subtitle: `Select container for ${host}:`,
    items: containers,
    onSelect: async (selected) => {
      await send('tab.open', { containerId: selected.id, url: currentTab.url });
      window.close();
    },
  });
});

api.runtime.onMessage?.addListener((msg) => {
  if (msg?.type === 'containers.changed') {
    refresh();
  }
});

refresh();
