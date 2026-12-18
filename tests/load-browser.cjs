const legacy = process.argv[2],
  ROUNDS = 3,
  PAGES = ['index', 'status', 'profile', 'login', 'downloads', 'admin', 'about'];
const fs = require('fs'),
  p = require('path'),
  cp = require('child_process'),
  z = require('zlib'),
  http = require('http'),
  os = require('os'),
  { performance } = require('perf_hooks');
const browser = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
// Turn off browser caching, use 625 bytes/ms shared across requests plus 80 ms latency.
const tmp = fs.mkdtempSync(p.join(os.tmpdir(), 'gcmc-speed-'));
const user = {
  id: 1,
  username: 'TestPlayer',
  nickname: 'Test',
  email: 'test@example.invalid',
  role: 'admin',
  status: 'active',
  email_verified: 1,
  created_at: '2026-01-01 00:00:00',
};
const api = {
  '/api/csrf-token': { csrfToken: 'fixture' },
  '/api/auth/me': { user },
  '/api/auth/sessions': { sessions: [] },
  '/api/community/summary': {
    tickets: 0,
    pending: 0,
    unread: 0,
    favorites: 0,
    queue: { requests: 0, tickets: 0 },
  },
  '/api/auth/login-history': { logs: [], total: 0 },
  '/api/game/bindings': { bindings: [] },
  '/api/admin/users': { users: [user] },
  '/api/admin/backups': { backups: [] },
  '/api/website': {
    downloadTitle: 'Client',
    downloadSubtitle: 'Info',
    cards: [{ title: 'Client', description: 'ok', buttonText: 'Get', url: 'https://example.com' }],
  },
  '/api/ping': { online: true, players: { online: 1, max: 100 }, version: '1.21' },
};
const q = new Set();
let last = performance.now();
setInterval(() => {
  const now = performance.now(),
    n = Math.floor(((now - last) * 625) / Math.max(1, q.size));
  last = now;
  for (const a of q) {
    a.r.write(a.b.subarray(a.o, a.o + n));
    a.o += n;
    if (a.o >= a.b.length) {
      a.r.end();
      q.delete(a);
    }
  }
}, 10).unref();
let rows = [];
let page, counts, bytes, report;
function script() {
  if (['/admin.html', '/profile.html'].includes(location.pathname)) {
    localStorage.ctmc_token = 'fixture';
    localStorage.ctmc_user = JSON.stringify(USER);
  } else {
    localStorage.clear();
  }
  let lcp = 0,
    errors = 0;
  addEventListener('unhandledrejection', () => errors++);
  new PerformanceObserver((l) => {
    for (const e of l.getEntries()) lcp = e.startTime;
  }).observe({ type: 'largest-contentful-paint', buffered: true });
  addEventListener('error', () => errors++);
  const raw = fetch;
  window.fetch = (u, opt) => raw(/^https:/.test(u) ? '/api/ping' : u, opt);
  document.addEventListener('DOMContentLoaded', () => {
    let d = performance.now();
    setTimeout(() => {
      let a = performance
        .getEntriesByType('resource')
        .filter((x) => x.name.includes('/api/'))
        .map((x) => [new URL(x.name).pathname, Math.round(x.responseEnd)]);
      navigator.sendBeacon(
        '/report',
        JSON.stringify([
          Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime || 0),
          Math.round(lcp),
          Math.round(d),
          a,
          errors,
        ]),
      );
    }, 760);
  });
}
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};
let gate;
const app = require('express')();
require('../src/middleware/assets').install(app);
const origin = app.listen(0, '127.0.0.1');
function load(u) {
  return new Promise((resolve, reject) =>
    http
      .get(
        { host: '127.0.0.1', port: origin.address().port, path: u, headers: { 'accept-encoding': 'gzip' } },
        (res) => {
          const parts = [];
          res
            .on('data', (b) => parts.push(b))
            .on('end', () => {
              if (res.statusCode !== 200) console.log('bad', u, res.statusCode);
              let b = Buffer.concat(parts);
              resolve(res.headers['content-encoding'] === 'gzip' ? z.gunzipSync(b) : b);
            });
        },
      )
      .on('error', reject),
  );
}
api['/api/auth/me'].overview = {
  summary: api['/api/community/summary'],
  sessions: 1,
  logins: 1,
  bindings: [],
};
api['/api/admin/stats'] = { total: 1, admins: 1, banned: 0, twoFa: 0 };
api['/api/admin/overview'] = {
  user,
  stats: api['/api/admin/stats'],
  summary: api['/api/community/summary'],
  backups: [],
};
api['/api/status'] = { source: 'mcstatus.io', latency: 80, data: api['/api/ping'] };
const server = http.createServer(async (req, r) => {
  const u = new URL(req.url, 'http://localhost').pathname;
  if (u === '/gate') {
    gate = r;
    return;
  }
  if (u === '/report') {
    let x = '';
    req.on('data', (b) => (x += b));
    req.on('end', () => {
      report = JSON.parse(x);
      r.end();
      gate?.end();
    });
    return;
  }
  let b,
    t = types[p.extname(u)];
  if (u.startsWith('/api/')) {
    b = Buffer.from(JSON.stringify(api[u] || {}));
    t = 'application/json';
  } else if (u === '/' + page + '.html') {
    let html = (legacy ? fs.readFileSync(p.join(legacy, page + '.html')) : await load(u))
      .toString()
      .replace(
        /<link[^>]+(?:preconnect|dns-prefetch)[^>]*>|<script[^>]+src="(?:https:|[^"]*vendor\/altcha\/)[^>]+><\/script>/g,
        '',
      );

    b = Buffer.from(
      html
        .replace(
          '<head>',
          '<head><script>const USER=' + JSON.stringify(user) + ';(' + script.toString() + ')()</script>',
        )
        .replace('</body>', '<img hidden src="/gate"></body>'),
    );
  } else if (u.startsWith('/assets/')) {
    b = await load(u);
  } else if (
    /^\/(js|css|images|vendor|public)\//.test(u) &&
    !u.includes('..') &&
    fs.existsSync(p.join(legacy || 'public', u))
  ) {
    b = fs.readFileSync(p.join(legacy || 'public', u));
  } else {
    r.writeHead(404);
    r.end();
    return;
  }
  if ((!legacy || process.env.COMPRESSED) && /\.(js|css|html)$/.test(u)) {
    b = z.gzipSync(b, { level: 6 });
    r.setHeader('Content-Encoding', 'gzip');
  }
  counts.push(u);
  bytes += b.length;
  r.setHeader('Content-Security-Policy', "default-src 'self' 'unsafe-inline' data: blob:");
  r.setHeader('Cache-Control', 'no-store');
  r.setHeader('Content-Type', t || 'application/octet-stream');
  r.setHeader('Content-Length', b.length);
  setTimeout(() => q.add({ b, r, o: 0 }), 80);
});
server.listen(0, '127.0.0.1', async () => {
  try {
    for (let i = 0; i < ROUNDS; i++)
      for (page of PAGES) {
        counts = [];
        bytes = 0;
        report = null;
        gate = null;
        await new Promise((ok, bad) =>
          cp.execFile(
            browser,
            [
              '--headless',
              '--no-first-run',
              '--disable-gpu',
              '--disable-background-networking',
              '--window-size=1366,900',
              '--user-data-dir=' + tmp,
              '--dump-dom',
              'http://127.0.0.1:' + server.address().port + '/' + page + '.html',
            ],
            { windowsHide: true, timeout: 12000, maxBuffer: 2e6 },
            (e, out) => (e ? bad(Error(e.message.slice(0, 90))) : ok()),
          ),
        );
        if (!report || report[4]) console.log('errors', page, report);
        else
          rows.push([
            page,
            'median',
            bytes,
            report[0],
            report[2],
            Math.max(0, ...report[3].map((x) => x[1])),
          ]);
      }
  } finally {
    console.log('page runs bytes FCP_ms DOM_ms last_API_ms');
    for (const pg of PAGES) {
      const a = rows.filter((r) => r[0] === pg);
      if (a.length !== ROUNDS) process.exitCode = 1;
      console.log(
        pg,
        a.length,
        ...[2, 3, 4, 5].map((k) => a.map((x) => x[k]).sort((a, b) => a - b)[Math.floor(a.length / 2)]),
      );
    }
    origin.close();
    server.close();
    server.closeAllConnections();
    fs.rmSync(tmp, {recursive:true, force:true, maxRetries:5});
  }
});
