// src/core/registry.js
import { AcError } from './errors.js';
import { MAX_CONTAINERS, NAME_MAX, COLORS, ICONS } from './constants.js';

const STORAGE_KEY = 'ac.containers';

function generateId(rand) {
  const bytes = new Uint8Array(4);
  if (rand && typeof rand.getRandomValues === 'function') {
    rand.getRandomValues(bytes);
  } else if (rand && typeof rand.randomBytes === 'function') {
    bytes.set(rand.randomBytes(4));
  } else {
    for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let hex = '';
  for (let i = 0; i < 4; i++) hex += bytes[i].toString(16).padStart(2, '0');
  return `c_${hex.toLowerCase()}`;
}

export function makeRegistry(storage, now = Date.now, rand = globalThis.crypto) {
  async function loadContainers() {
    const data = await storage.getLocal(STORAGE_KEY);
    const list = data[STORAGE_KEY];
    return Array.isArray(list) ? list : [];
  }

  async function saveContainers(list) {
    await storage.setLocal({ [STORAGE_KEY]: list });
  }

  function validateName(rawName) {
    if (typeof rawName !== 'string') {
      throw new AcError('BAD_REQUEST', 'Container name must be a string');
    }
    const trimmed = rawName.trim();
    if (trimmed.length < 1 || trimmed.length > NAME_MAX) {
      throw new AcError('BAD_REQUEST', `Container name must be 1-${NAME_MAX} characters`);
    }
    return trimmed;
  }

  function validateColor(color) {
    if (!COLORS.includes(color)) {
      throw new AcError('BAD_REQUEST', `Invalid container color: ${color}`);
    }
    return color;
  }

  function validateIcon(icon) {
    if (!ICONS.includes(icon)) {
      throw new AcError('BAD_REQUEST', `Invalid container icon: ${icon}`);
    }
    return icon;
  }

  return {
    async list() {
      const list = await loadContainers();
      return [...list].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    },

    async get(id) {
      const list = await loadContainers();
      return list.find((c) => c.id === id) || null;
    },

    async create({ name, color, icon }) {
      const list = await loadContainers();
      if (list.length >= MAX_CONTAINERS) {
        throw new AcError('LIMIT_REACHED', `Maximum of ${MAX_CONTAINERS} containers reached`);
      }

      const validName = validateName(name);
      const validColor = validateColor(color);
      const validIcon = validateIcon(icon);

      const nameLower = validName.toLowerCase();
      if (list.some((c) => c.name.toLowerCase() === nameLower)) {
        throw new AcError('NAME_TAKEN', `Container name "${validName}" is already taken`);
      }

      let id;
      let attempts = 0;
      do {
        id = generateId(rand);
        attempts++;
        if (attempts > 100) {
          throw new AcError('INTERNAL', 'Failed to generate unique container id');
        }
      } while (list.some((c) => c.id === id));

      const nextOrder = list.reduce((max, c) => Math.max(max, c.order ?? 0), -1) + 1;

      const newContainer = {
        id,
        name: validName,
        color: validColor,
        icon: validIcon,
        createdAt: now(),
        order: nextOrder,
      };

      list.push(newContainer);
      await saveContainers(list);
      return { ...newContainer };
    },

    async update(id, patch = {}) {
      const list = await loadContainers();
      const index = list.findIndex((c) => c.id === id);
      if (index === -1) {
        throw new AcError('NOT_FOUND', `Container ${id} not found`);
      }

      const current = list[index];
      let updatedName = current.name;
      let updatedColor = current.color;
      let updatedIcon = current.icon;

      if (patch.name !== undefined) {
        const validName = validateName(patch.name);
        const nameLower = validName.toLowerCase();
        if (list.some((c) => c.id !== id && c.name.toLowerCase() === nameLower)) {
          throw new AcError('NAME_TAKEN', `Container name "${validName}" is already taken`);
        }
        updatedName = validName;
      }

      if (patch.color !== undefined) {
        updatedColor = validateColor(patch.color);
      }

      if (patch.icon !== undefined) {
        updatedIcon = validateIcon(patch.icon);
      }

      const updatedContainer = {
        ...current,
        name: updatedName,
        color: updatedColor,
        icon: updatedIcon,
      };

      list[index] = updatedContainer;
      await saveContainers(list);
      return { ...updatedContainer };
    },

    async remove(id) {
      const list = await loadContainers();
      const filtered = list.filter((c) => c.id !== id);
      if (filtered.length !== list.length) {
        await saveContainers(filtered);
      }
    },
  };
}

