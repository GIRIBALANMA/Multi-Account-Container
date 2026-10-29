// test/server/server.js   run: PORT=4000 node test/server/server.js
// Zero-dependency multi-account test site. Use hosts like
//   http://localhost:4000  http://app.localhost:4000  http://other.localhost:4000
// (*.localhost resolves to loopback in Chromium and Firefox).
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT || 4000);
const rid = () => crypto.randomBytes(6).toString('hex');
const parseCookies = (h = '') =>
  Object.fromEntries(h.split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
    const i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)];
  }));
const page = (body) => `<!doctype html><meta charset="utf-8"><title>test site</title>${body}`;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const cookies = parseCookies(req.headers.cookie);
  const user = cookies.sid ? cookies.sid.split('.')[0] : null;
  const send = (code, type, body, headers = {}) => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
    res.end(body);
  };

  if (url.pathname === '/login') {            // GET /login?user=alice  -> 302 /home
    const u = (url.searchParams.get('user') || 'anon').replace(/[^a-z0-9_-]/gi, '');
    return send(302, 'text/plain', 'redirecting', {
      Location: '/home',
      'Set-Cookie': [
        `sid=${u}.${rid()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400`,
        `csrf=${rid()}; Path=/; SameSite=Lax; Max-Age=86400`,
        `sessiononly=${u}; Path=/`,             // session cookie (no expiry)
      ],
    });
  }
  if (url.pathname === '/logout') {
    return send(302, 'text/plain', 'bye', {
      Location: '/home',
      'Set-Cookie': ['sid=; Path=/; Max-Age=0', 'csrf=; Path=/; Max-Age=0', 'sessiononly=; Path=/; Max-Age=0'],
    });
  }
  if (url.pathname === '/whoami') {
    return send(200, 'application/json', JSON.stringify({ user, cookieHeader: req.headers.cookie || '' }));
  }
  if (url.pathname === '/home') {
    return send(200, 'text/html', page(`
      <h1 id="user">${user ?? 'logged-out'}</h1>
      <pre id="doc-cookie"></pre><pre id="ls"></pre><pre id="whoami"></pre>
      <script>
        const who = ${JSON.stringify(user)};
        if (who && !localStorage.getItem('owner')) localStorage.setItem('owner', who);
        document.cookie = 'jsflag=' + (who || 'none') + '; Path=/; Max-Age=86400';
        document.getElementById('doc-cookie').textContent = document.cookie;
        document.getElementById('ls').textContent = 'localStorage.owner=' + localStorage.getItem('owner');
        fetch('/whoami').then(r => r.json()).then(j => {
          document.getElementById('whoami').textContent = JSON.stringify(j);
        });
      </script>
      <a href="/login?user=alice">login alice</a> <a href="/login?user=bob">login bob</a>
      <a href="/logout">logout</a>`));
  }
  if (url.pathname === '/early') {           // spike S-08: is the shim there before page scripts?
    return send(200, 'text/html', page(`<script>window.__early = !!window.__acShim;</script>
      <h1 id="early"></h1><script>document.getElementById('early').textContent = String(window.__early);</script>`));
  }
  send(200, 'text/html', page('<a href="/home">home</a>'));
});

server.on('upgrade', (req, socket, head) => {
  const cookieHeader = req.headers.cookie || '';
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const digest = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${digest}\r\n\r\n`
  );
  // Send cookieHeader in a simple WebSocket text frame
  const payload = Buffer.from(JSON.stringify({ cookieHeader }));
  let headerBuf;
  if (payload.length < 126) {
    headerBuf = Buffer.from([0x81, payload.length]);
  } else {
    headerBuf = Buffer.alloc(4);
    headerBuf[0] = 0x81;
    headerBuf[1] = 126;
    headerBuf.writeUInt16BE(payload.length, 2);
  }
  socket.write(Buffer.concat([headerBuf, payload]));
});

server.listen(PORT, () => console.log(`test site on http://localhost:${PORT}`));
