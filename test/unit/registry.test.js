// test/unit/registry.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRegistry } from '../../src/core/registry.js';
import { AcError } from '../../src/core/errors.js';

function createMockStorage() {
  const store = {};
  return {
    async getLocal(keys) {
      if (typeof keys === 'string') return { [keys]: store[keys] };
      const out = {};
      for (const k of keys) out[k] = store[k];
      return out;
    },
    async setLocal(obj) {
      Object.assign(store, obj);
    },
    _store: store,
  };
}

test('1. create basic container and verify fields', async () => {
  const reg = makeRegistry(createMockStorage(), () => 1000);
  const c = await reg.create({ name: 'Work', color: 'blue', icon: 'briefcase' });
  assert.equal(c.name, 'Work');
  assert.equal(c.color, 'blue');
  assert.equal(c.icon, 'briefcase');
  assert.equal(c.createdAt, 1000);
  assert.equal(c.order, 0);
  assert.match(c.id, /^c_[0-9a-f]{8}$/);
});

test('2. name trimming and empty name rejection', async () => {
  const reg = makeRegistry(createMockStorage());
  const c = await reg.create({ name: '  Personal  ', color: 'red', icon: 'cart' });
  assert.equal(c.name, 'Personal');

  await assert.rejects(
    () => reg.create({ name: '   ', color: 'green', icon: 'circle' }),
    (err) => err instanceof AcError && err.code === 'BAD_REQUEST'
  );
});

test('3. name maximum length validation (32 characters)', async () => {
  const reg = makeRegistry(createMockStorage());
  const valid32 = 'a'.repeat(32);
  const c = await reg.create({ name: valid32, color: 'blue', icon: 'circle' });
  assert.equal(c.name, valid32);

  const invalid33 = 'a'.repeat(33);
  await assert.rejects(
    () => reg.create({ name: invalid33, color: 'blue', icon: 'circle' }),
    (err) => err instanceof AcError && err.code === 'BAD_REQUEST'
  );
});

test('4. case-insensitive name uniqueness on create', async () => {
  const reg = makeRegistry(createMockStorage());
  await reg.create({ name: 'Banking', color: 'green', icon: 'dollar' });

  await assert.rejects(
    () => reg.create({ name: 'banking', color: 'yellow', icon: 'cart' }),
    (err) => err instanceof AcError && err.code === 'NAME_TAKEN'
  );
  await assert.rejects(
    () => reg.create({ name: '  BANKING  ', color: 'yellow', icon: 'cart' }),
    (err) => err instanceof AcError && err.code === 'NAME_TAKEN'
  );
});

test('5. invalid color rejection', async () => {
  const reg = makeRegistry(createMockStorage());
  await assert.rejects(
    () => reg.create({ name: 'Test', color: 'neon-purple', icon: 'circle' }),
    (err) => err instanceof AcError && err.code === 'BAD_REQUEST'
  );
});

test('6. invalid icon rejection', async () => {
  const reg = makeRegistry(createMockStorage());
  await assert.rejects(
    () => reg.create({ name: 'Test', color: 'blue', icon: 'spaceship' }),
    (err) => err instanceof AcError && err.code === 'BAD_REQUEST'
  );
});

test('7. maximum 32 containers limit enforcement', async () => {
  const reg = makeRegistry(createMockStorage());
  for (let i = 0; i < 32; i++) {
    await reg.create({ name: `Cont-${i}`, color: 'blue', icon: 'circle' });
  }

  await assert.rejects(
    () => reg.create({ name: 'Cont-33', color: 'blue', icon: 'circle' }),
    (err) => err instanceof AcError && err.code === 'LIMIT_REACHED'
  );
});

test('8. get container by id or null if not found', async () => {
  const reg = makeRegistry(createMockStorage());
  const created = await reg.create({ name: 'Finance', color: 'green', icon: 'dollar' });
  const found = await reg.get(created.id);
  assert.deepEqual(found, created);

  const missing = await reg.get('c_nonexist');
  assert.equal(missing, null);
});

test('9. update container name, color, icon', async () => {
  const reg = makeRegistry(createMockStorage());
  const created = await reg.create({ name: 'OldName', color: 'blue', icon: 'circle' });
  const updated = await reg.update(created.id, {
    name: 'NewName',
    color: 'orange',
    icon: 'gift',
  });
  assert.equal(updated.name, 'NewName');
  assert.equal(updated.color, 'orange');
  assert.equal(updated.icon, 'gift');

  const loaded = await reg.get(created.id);
  assert.equal(loaded.name, 'NewName');
});

test('10. update to taken name throws NAME_TAKEN', async () => {
  const reg = makeRegistry(createMockStorage());
  const c1 = await reg.create({ name: 'Container1', color: 'blue', icon: 'circle' });
  const c2 = await reg.create({ name: 'Container2', color: 'red', icon: 'cart' });

  await assert.rejects(
    () => reg.update(c2.id, { name: 'container1' }),
    (err) => err instanceof AcError && err.code === 'NAME_TAKEN'
  );

  // Updating own name to same (or different casing) is allowed
  const selfUpdated = await reg.update(c1.id, { name: 'CONTAINER1' });
  assert.equal(selfUpdated.name, 'CONTAINER1');
});

test('11. update non-existent container throws NOT_FOUND', async () => {
  const reg = makeRegistry(createMockStorage());
  await assert.rejects(
    () => reg.update('c_unknown', { name: 'Something' }),
    (err) => err instanceof AcError && err.code === 'NOT_FOUND'
  );
});

test('12. remove container and order stability', async () => {
  const reg = makeRegistry(createMockStorage());
  const c1 = await reg.create({ name: 'A', color: 'blue', icon: 'circle' });
  const c2 = await reg.create({ name: 'B', color: 'red', icon: 'cart' });
  const c3 = await reg.create({ name: 'C', color: 'green', icon: 'tree' });

  await reg.remove(c2.id);

  const list = await reg.list();
  assert.equal(list.length, 2);
  assert.equal(list[0].id, c1.id);
  assert.equal(list[1].id, c3.id);
  assert.equal(await reg.get(c2.id), null);
});

test('13. id format validation and uniqueness', async () => {
  const ids = new Set();
  const reg = makeRegistry(createMockStorage());
  for (let i = 0; i < 15; i++) {
    const c = await reg.create({ name: `Test-${i}`, color: 'blue', icon: 'circle' });
    assert.match(c.id, /^c_[0-9a-f]{8}$/);
    assert.ok(!ids.has(c.id));
    ids.add(c.id);
  }
});

