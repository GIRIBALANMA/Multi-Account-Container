// src/options/options.js
import { COLORS, ICONS, ICON_EMOJI } from '../core/constants.js';

const api = typeof browser !== 'undefined' ? browser : chrome;

const tbody = document.getElementById('containers-tbody');
const settingsForm = document.getElementById('settings-form');
const checkPersistSession = document.getElementById('setting-persist-session-cookies');
const checkBlockSw = document.getElementById('setting-block-service-workers');
const checkStrictCache = document.getElementById('setting-strict-cache');
const checkInpageIndicator = document.getElementById('setting-inpage-indicator');
const checkUseTabGroups = document.getElementById('setting-use-tabgroups');
const saveStatus = document.getElementById('save-status');

async function send(type, payload = {}) {
  return await api.runtime.sendMessage({ type, ...payload });
}

async function loadContainers() {
  const res = await send('containers.list');
  const list = res?.ok ? res.data?.containers || [] : [];
  renderContainers(list);
}

function renderContainers(containers) {
  tbody.textContent = '';
  if (containers.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.style.textAlign = 'center';
    td.style.padding = '20px';
    td.style.color = 'var(--text-muted)';
    td.textContent = 'No containers created yet.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  for (const c of containers) {
    const tr = document.createElement('tr');

    // 1. Name cell
    const tdName = document.createElement('td');
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.value = c.name; // R6: safe property
    nameInput.maxLength = 32;
    tdName.appendChild(nameInput);

    // 2. Color cell
    const tdColor = document.createElement('td');
    const colorSelect = document.createElement('select');
    for (const col of COLORS) {
      const opt = document.createElement('option');
      opt.value = col;
      opt.textContent = col.charAt(0).toUpperCase() + col.slice(1);
      if (col === c.color) opt.selected = true;
      colorSelect.appendChild(opt);
    }
    tdColor.appendChild(colorSelect);

    // 3. Icon cell
    const tdIcon = document.createElement('td');
    const iconSelect = document.createElement('select');
    for (const ic of ICONS) {
      const opt = document.createElement('option');
      opt.value = ic;
      opt.textContent = `${ICON_EMOJI[ic] || '⚪'} ${ic}`;
      if (ic === c.icon) opt.selected = true;
      iconSelect.appendChild(opt);
    }
    tdIcon.appendChild(iconSelect);

    // 4. Actions cell
    const tdActions = document.createElement('td');
    const actionsDiv = document.createElement('div');
    actionsDiv.className = 'table-actions';

    const btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.className = 'btn btn-secondary btn-sm';
    btnSave.textContent = 'Update';
    btnSave.addEventListener('click', async () => {
      const newName = nameInput.value.trim();
      if (!newName) return;
      const res = await send('containers.update', {
        id: c.id,
        name: newName,
        color: colorSelect.value,
        icon: iconSelect.value,
      });
      if (res?.ok) {
        btnSave.textContent = 'Saved!';
        setTimeout(() => (btnSave.textContent = 'Update'), 1500);
      } else {
        alert(res?.error?.message || 'Update failed');
      }
    });

    const btnClear = document.createElement('button');
    btnClear.type = 'button';
    btnClear.className = 'btn btn-secondary btn-sm';
    btnClear.textContent = 'Clear Data';
    btnClear.addEventListener('click', async () => {
      if (confirm(`Clear all saved cookies and logins for container "${c.name}"?`)) {
        await send('containers.clearData', { id: c.id });
        btnClear.textContent = 'Cleared!';
        setTimeout(() => (btnClear.textContent = 'Clear Data'), 1500);
      }
    });

    const btnDelete = document.createElement('button');
    btnDelete.type = 'button';
    btnDelete.className = 'btn btn-danger btn-sm';
    btnDelete.textContent = 'Delete';
    btnDelete.addEventListener('click', async () => {
      if (confirm(`Delete container "${c.name}"? This closes its tabs and purges all data.`)) {
        const res = await send('containers.delete', { id: c.id });
        if (res?.ok) {
          loadContainers();
        } else {
          alert(res?.error?.message || 'Delete failed');
        }
      }
    });

    actionsDiv.appendChild(btnSave);
    actionsDiv.appendChild(btnClear);
    actionsDiv.appendChild(btnDelete);
    tdActions.appendChild(actionsDiv);

    tr.appendChild(tdName);
    tr.appendChild(tdColor);
    tr.appendChild(tdIcon);
    tr.appendChild(tdActions);

    tbody.appendChild(tr);
  }
}

async function loadSettings() {
  const res = await send('settings.get');
  if (res?.ok && res.data?.settings) {
    const s = res.data.settings;
    checkPersistSession.checked = !!s.persistSessionCookies;
    checkBlockSw.checked = !!s.blockServiceWorkers;
    checkStrictCache.checked = !!s.strictCache;
    if (checkInpageIndicator) checkInpageIndicator.checked = s.showInPageIndicator !== false;
    if (checkUseTabGroups) checkUseTabGroups.checked = !!s.useTabGroups;
  }
}

settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const patch = {
    persistSessionCookies: checkPersistSession.checked,
    blockServiceWorkers: checkBlockSw.checked,
    strictCache: checkStrictCache.checked,
    showInPageIndicator: checkInpageIndicator ? checkInpageIndicator.checked : true,
    useTabGroups: checkUseTabGroups ? checkUseTabGroups.checked : false,
  };
  const res = await send('settings.set', { patch });
  if (res?.ok) {
    saveStatus.textContent = 'Settings saved successfully!';
    setTimeout(() => (saveStatus.textContent = ''), 2500);
  } else {
    alert(res?.error?.message || 'Failed to save settings');
  }
});

const formCreate = document.getElementById('create-container-form');
const inputNewName = document.getElementById('new-container-name');
const selectNewColor = document.getElementById('new-container-color');
const selectNewIcon = document.getElementById('new-container-icon');
const createStatus = document.getElementById('create-status');

if (formCreate) {
  formCreate.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = inputNewName.value.trim();
    const color = selectNewColor.value;
    const icon = selectNewIcon.value;
    if (!name) return;

    const res = await send('containers.create', { name, color, icon });
    if (res?.ok) {
      inputNewName.value = '';
      if (createStatus) {
        createStatus.textContent = `Container "${name}" created!`;
        createStatus.style.color = '#10b981';
        setTimeout(() => (createStatus.textContent = ''), 2500);
      }
      loadContainers();
    } else {
      if (createStatus) {
        createStatus.textContent = res?.error?.message || 'Failed to create container';
        createStatus.style.color = '#ef4444';
      }
    }
  });
}

api.runtime.onMessage?.addListener((msg) => {
  if (msg?.type === 'containers.changed') {
    loadContainers();
  }
});

loadContainers();
loadSettings();
