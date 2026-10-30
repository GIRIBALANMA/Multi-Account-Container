// src/popup/popup.js
import { ICON_EMOJI } from '../core/constants.js';

const api = typeof browser !== 'undefined' ? browser : chrome;

const listEl = document.getElementById('containers-list');
const activeTabStatusEl = document.getElementById('active-tab-status');
const activeTabDomainEl = document.getElementById('active-tab-domain');
const btnOptions = document.getElementById('btn-options');
const btnShowCreate = document.getElementById('btn-show-create');
const btnCancelCreate = document.getElementById('btn-cancel-create');
const formCreateContainer = document.getElementById('create-form-container');
const formCreate = document.getElementById('form-create');
const inputCreateName = document.getElementById('create-name');
const selectCreateColor = document.getElementById('create-color');
const selectCreateIcon = document.getElementById('create-icon');
const btnMoveTab = document.getElementById('btn-move-tab');
const actionModal = document.getElementById('action-modal');
const modalTitle = document.getElementById('modal-title');
const modalSubtitle = document.getElementById('modal-subtitle');
const modalClose = document.getElementById('modal-close');
const modalContainerList = document.getElementById('modal-container-list');
const createError = document.getElementById('create-error');

let currentTab = null;
let currentContainerId = null;
let containers = [];
let currentHost = '';
let isWebUrl = false;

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

  isWebUrl = false;
  currentHost = '';
  if (currentTab?.url) {
    try {
      const u = new URL(currentTab.url);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        isWebUrl = true;
        currentHost = u.hostname.replace(/^www\./, '');
      }
    } catch {}
  }

  // 2. Get container of active tab
  if (currentTab) {
    const infoRes = await send('tab.info', { tabId: currentTab.id });
    currentContainerId = infoRes?.ok ? infoRes.data?.containerId : null;
  }

  // 3. Get all containers with tab counts and tab IDs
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
    } else {
      text.textContent = 'Unassigned Container';
    }
  } else {
    text.textContent = 'Default (No container)';
  }
  activeTabStatusEl.appendChild(dot);
  activeTabStatusEl.appendChild(text);

  // Show current site hostname if on web page
  if (activeTabDomainEl) {
    activeTabDomainEl.textContent = currentHost || '';
    activeTabDomainEl.style.display = currentHost ? 'inline-block' : 'none';
  }

  // Move tab is always enabled as long as there are containers to move between
  btnMoveTab.disabled = containers.length === 0;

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
    li.className = 'container-row' + (c.id === currentContainerId ? ' is-current' : '');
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
    nameSpan.textContent = c.name;

    left.appendChild(itemDot);
    left.appendChild(iconSpan);
    left.appendChild(nameSpan);

    const right = document.createElement('div');
    right.className = 'row-right';

    // 1. Current Active Container Indicator
    if (c.id === currentContainerId) {
      const activeTag = document.createElement('span');
      activeTag.className = 'current-tag';
      activeTag.textContent = 'Active';
      right.appendChild(activeTag);
    }

    // 2. Open Tab(s) Jump Chip
    if (c.tabCount > 0) {
      const jumpChip = document.createElement('button');
      jumpChip.type = 'button';
      jumpChip.className = 'tab-chip jump-chip';
      jumpChip.textContent = `👁 ${c.tabCount}`;
      jumpChip.title = `Switch to ${c.name} tab`;
      jumpChip.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (c.tabIds && c.tabIds.length > 0) {
          await send('tab.focus', { tabId: c.tabIds[0] });
          window.close();
        }
      });
      right.appendChild(jumpChip);
    }

    // 3. 1-Click "Open Site in Container" (if currently on a website and not this container)
    if (isWebUrl && c.id !== currentContainerId) {
      const openSiteBtn = document.createElement('button');
      openSiteBtn.type = 'button';
      openSiteBtn.className = 'row-action-btn open-site-btn';
      openSiteBtn.textContent = '↗ Open';
      openSiteBtn.title = `Open ${currentHost} in ${c.name}`;
      openSiteBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await send('tab.open', { containerId: c.id, url: currentTab.url });
        window.close();
      });
      right.appendChild(openSiteBtn);
    }

    // 4. "+" New Blank Tab in Container
    const newTabBtn = document.createElement('button');
    newTabBtn.type = 'button';
    newTabBtn.className = 'row-action-btn new-tab-btn';
    newTabBtn.textContent = '+';
    newTabBtn.title = `New blank tab in ${c.name}`;
    newTabBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await send('tab.open', { containerId: c.id });
      window.close();
    });
    right.appendChild(newTabBtn);

    li.appendChild(left);
    li.appendChild(right);

    // Clicking anywhere on the row:
    // - If has tabs: jump to tab!
    // - Else if on website: open website!
    // - Else: open blank tab!
    const onRowClick = async () => {
      if (c.id === currentContainerId) {
        return; // already on this tab
      }
      if (c.tabCount > 0 && c.tabIds && c.tabIds.length > 0) {
        await send('tab.focus', { tabId: c.tabIds[0] });
      } else if (isWebUrl && currentTab?.url) {
        await send('tab.open', { containerId: c.id, url: currentTab.url });
      } else {
        await send('tab.open', { containerId: c.id });
      }
      window.close();
    };

    li.addEventListener('click', onRowClick);
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onRowClick();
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
  if (targets.length === 0 && !currentContainerId) return;

  const items = currentContainerId
    ? [
        {
          id: null,
          name: 'Default (No Container)',
          color: 'grey',
          icon: 'circle',
        },
        ...targets,
      ]
    : targets;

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

api.runtime.onMessage?.addListener((msg) => {
  if (msg?.type === 'containers.changed') {
    refresh();
  }
});

refresh();
