// test/unit/cookiejar.test.js   run: node --test test/unit
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CookieJar, parseSetCookie, domainMatch, pathMatch, defaultPath,
} from '../../src/adapters/chromium/cookiejar.js';

const NOW = 1_700_000_000_000;
const U = 'https://app.example.com/a/b/c';

test('domainMatch / pathMatch / defaultPath', () => {
  assert.ok(domainMatch('a.example.com', 'example.com'));
  assert.ok(domainMatch('example.com', 'example.com'));
  assert.ok(!domainMatch('badexample.com', 'example.com'));
  assert.ok(!domainMatch('example.com', 'a.example.com'));
  assert.ok(!domainMatch('1.2.3.4', '3.4'));
  assert.ok(pathMatch('/a/b', '/a'));
  assert.ok(pathMatch('/a', '/a'));
  assert.ok(pathMatch('/a/', '/a/'));
  assert.ok(!pathMatch('/ab', '/a'));
  assert.equal(defaultPath('/a/b/c'), '/a/b');
  assert.equal(defaultPath('/a'), '/');
  assert.equal(defaultPath('/'), '/');
});

test('parse basic cookie: host-only, default path', () => {
  const c = parseSetCookie('sid=abc123; HttpOnly; Secure; SameSite=Lax', U, NOW);
  assert.equal(c.name, 'sid'); assert.equal(c.value, 'abc123');
  assert.equal(c.domain, 'app.example.com'); assert.equal(c.hostOnly, true);
  assert.equal(c.path, '/a/b'); assert.equal(c.httpOnly, true);
  assert.equal(c.secure, true); assert.equal(c.sameSite, 'lax');
  assert.equal(c.expiresAt, null);
});

test('Domain attribute widens scope; mismatched domain is rejected', () => {
  const ok = parseSetCookie('x=1; Domain=.example.com; Path=/', U, NOW);
  assert.equal(ok.domain, 'example.com'); assert.equal(ok.hostOnly, false);
  assert.equal(parseSetCookie('x=1; Domain=other.com', U, NOW), null);
  assert.equal(parseSetCookie('x=1; Domain=com', 'https://example.com/', NOW), null); // public suffix
});

test('Max-Age beats Expires; Max-Age<=0 means delete; 400 day cap', () => {
  const a = parseSetCookie('x=1; Max-Age=60; Expires=Wed, 01 Jan 2100 00:00:00 GMT', U, NOW);
  assert.equal(a.expiresAt, NOW + 60_000);
  assert.equal(parseSetCookie('x=1; Max-Age=0', U, NOW).expiresAt, 0);
  const far = parseSetCookie('x=1; Max-Age=999999999', U, NOW);
  assert.equal(far.expiresAt, NOW + 400 * 24 * 3600 * 1000);
});

test('Secure / SameSite=None / prefixes validation', () => {
  assert.equal(parseSetCookie('x=1; Secure', 'http://example.com/', NOW), null);
  assert.equal(parseSetCookie('x=1; SameSite=None', U, NOW), null); // None needs Secure
  assert.ok(parseSetCookie('x=1; Secure; SameSite=None', U, NOW));
  assert.equal(parseSetCookie('__Secure-x=1', U, NOW), null);
  assert.ok(parseSetCookie('__Secure-x=1; Secure', U, NOW));
  assert.equal(parseSetCookie('__Host-x=1; Secure; Path=/; Domain=example.com', U, NOW), null);
  assert.equal(parseSetCookie('__Host-x=1; Secure; Path=/a', U, NOW), null);
  assert.ok(parseSetCookie('__Host-x=1; Secure; Path=/', U, NOW));
});

test('localhost is treated as a secure context for Secure cookies', () => {
  assert.ok(parseSetCookie('x=1; Secure', 'http://localhost:4000/', NOW));
  assert.ok(parseSetCookie('x=1; Secure', 'http://app.localhost:4000/', NOW));
});

test('malformed headers are ignored', () => {
  assert.equal(parseSetCookie('novalue', U, NOW), null);
  assert.equal(parseSetCookie('=', U, NOW), null);
  assert.equal(parseSetCookie('a=' + 'x'.repeat(5000), U, NOW), null);
});

test('jar: store, overwrite keeps createdAt, delete by Max-Age=0', () => {
  const jar = new CookieJar();
  assert.equal(jar.storeFromHeader('a=1; Path=/', U, NOW), 'stored');
  assert.equal(jar.storeFromHeader('a=2; Path=/', U, NOW + 5), 'stored');
  const [c] = jar.toJSON();
  assert.equal(c.value, '2'); assert.equal(c.createdAt, NOW);
  assert.equal(jar.storeFromHeader('a=; Path=/; Max-Age=0', U, NOW + 10), 'deleted');
  assert.equal(jar.toJSON().length, 0);
  assert.equal(jar.storeFromHeader('zzz=1; Max-Age=0', U, NOW), 'ignored');
});

test('request header: domain/path/secure filtering and ordering', () => {
  const jar = new CookieJar();
  jar.storeFromHeader('root=1; Path=/', 'https://app.example.com/', NOW);
  jar.storeFromHeader('deep=2; Path=/a/b', 'https://app.example.com/a/b/c', NOW + 1);
  jar.storeFromHeader('dom=3; Domain=example.com; Path=/', 'https://app.example.com/', NOW + 2);
  jar.storeFromHeader('ho=4; Path=/', 'https://example.com/', NOW + 3);
  const h = jar.headerFor('https://app.example.com/a/b/c', { now: NOW + 10 });
  assert.equal(h, 'deep=2; root=1; dom=3'); // longer path first, then oldest first
  assert.equal(jar.headerFor('https://example.com/', { now: NOW + 10 }), 'dom=3; ho=4');
  assert.equal(jar.headerFor('https://other.com/', { now: NOW + 10 }), '');
});

test('expired cookies are not sent', () => {
  const jar = new CookieJar();
  jar.storeFromHeader('a=1; Max-Age=10', U, NOW);
  assert.equal(jar.headerFor(U, { now: NOW + 5_000 }), 'a=1');
  assert.equal(jar.headerFor(U, { now: NOW + 11_000 }), '');
});

test('SameSite handling by request context', () => {
  const jar = new CookieJar();
  jar.storeFromHeader('s=1; SameSite=Strict', U, NOW);
  jar.storeFromHeader('l=1; SameSite=Lax', U, NOW + 1);
  jar.storeFromHeader('u=1', U, NOW + 2); // unspecified => lax-like
  jar.storeFromHeader('n=1; SameSite=None; Secure', U, NOW + 3);
  const names = (ctx) => jar.getCookiesForRequest(U, { now: NOW + 9, context: ctx }).map((c) => c.name).sort();
  assert.deepEqual(names('same-site'), ['l', 'n', 's', 'u']);
  assert.deepEqual(names('cross-site-navigation'), ['l', 'n', 'u']);
  assert.deepEqual(names('cross-site-subresource'), ['n']);
});

test('document.cookie hides HttpOnly and cannot set/overwrite HttpOnly', () => {
  const jar = new CookieJar();
  jar.storeFromHeader('sid=SECRET; HttpOnly; Path=/', 'https://example.com/', NOW);
  jar.storeFromHeader('csrf=T1; Path=/', 'https://example.com/', NOW + 1);
  assert.equal(jar.documentCookie('https://example.com/', NOW + 2), 'csrf=T1');
  assert.equal(jar.setFromDocument('sid=HACK', 'https://example.com/', NOW + 3), 'ignored');
  assert.equal(jar.setFromDocument('x=1; HttpOnly', 'https://example.com/', NOW + 3), 'ignored');
  assert.equal(jar.setFromDocument('theme=dark; Path=/', 'https://example.com/', NOW + 3), 'stored');
  assert.equal(jar.headerFor('https://example.com/', { now: NOW + 4 }), 'sid=SECRET; csrf=T1; theme=dark');
});

test('serialization round trip preserves behaviour (restart persistence)', () => {
  const jar = new CookieJar();
  jar.storeFromHeader('sid=1; HttpOnly; Path=/; Max-Age=3600', U, NOW);
  const restored = new CookieJar(JSON.parse(JSON.stringify(jar.toJSON())));
  assert.equal(restored.headerFor(U, { now: NOW + 1 }), jar.headerFor(U, { now: NOW + 1 }));
});

test('two jars never share state (container isolation at data level)', () => {
  const a = new CookieJar(); const b = new CookieJar();
  a.storeFromHeader('sid=alice; Path=/', 'https://github.com/', NOW);
  b.storeFromHeader('sid=bob; Path=/', 'https://github.com/', NOW);
  assert.equal(a.headerFor('https://github.com/', { now: NOW }), 'sid=alice');
  assert.equal(b.headerFor('https://github.com/', { now: NOW }), 'sid=bob');
});

test('headerForHost ignores path, honours domain/secure/expiry/SameSite', () => {
  const jar = new CookieJar();
  jar.storeFromHeader('deep=1; Path=/a/b', 'https://app.example.com/a/b/c', NOW);
  jar.storeFromHeader('dom=2; Domain=example.com; Path=/', 'https://app.example.com/', NOW + 1);
  jar.storeFromHeader('ho=3; Path=/', 'https://example.com/', NOW + 2);
  jar.storeFromHeader('tp=4; Secure; SameSite=None', 'https://app.example.com/', NOW + 3);
  jar.storeFromHeader('old=5; Max-Age=1', 'https://app.example.com/', NOW + 4);
  assert.equal(jar.headerForHost('app.example.com', { now: NOW + 10_000 }), 'deep=1; dom=2; tp=4');
  assert.equal(jar.headerForHost('example.com', { now: NOW + 10_000 }), 'dom=2; ho=3');
  assert.equal(jar.headerForHost('app.example.com', { now: NOW + 10_000, context: 'cross-site-subresource' }), 'tp=4');
});

