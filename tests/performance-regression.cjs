const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const nbt = require('prismarine-nbt');
const { DatabaseSync } = require('node:sqlite');

async function main() {
  const root = path.resolve(__dirname, '..');
  const temp = fs.mkdtempSync(path.join(__dirname, 'perf-'));
  process.env.GAME_API_KEY = crypto.randomBytes(32).toString('hex');
  process.env.ADMIN_PASSWORD = crypto.randomUUID();
  let db, server;
  const realFetch = global.fetch;
  try {
    for (const file of [
      'src',
      'server.js',
      'public/js',
      'public/css',
      'public/vendor',
      ...['index', 'login', 'downloads', 'status', 'admin', 'profile', 'about'].map((name) => 'public/'+name+'.html'),
    ]) {
      fs.cpSync(path.join(root, file), path.join(temp, file), { recursive: true });
    }
    const browser = process.argv.includes('--browser') ? require('./browser-check.cjs') : null;
    browser?.inject(temp);
    const app = require(path.join(temp, 'server'));
    const model = require(path.join(temp, 'src/models/db'));
    db = await model.getDb();
    const auth = require(path.join(temp, 'src/middleware/auth'));
    const user = model.stmts.findByUsername('admin');
    const token = auth.generateToken(user);
    model.sessionStmts.createSession(
      user.id,
      auth.hashToken(token),
      new Date(Date.now() + 3600000).toISOString(),
      'fixture',
      '127.0.0.1',
    );
    model.atomic(() => {
      for (let i = 0; i < 30; i++)
        model.stmts.insert('Tester' + i, 'test' + i + '@example.invalid', 'unused', '', 'user');
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    const headers = { Authorization: 'Bearer ' + token };
    const get = async (route) => {
      const response = await realFetch(base + route, { headers });
      assert.equal(response.status, 200, route);
      return response.json();
    };
    // The old avatar URL must still resolve outside the public document root.
    const avatar = path.join(temp, 'uploads', 'avatars', 'fixture.png');
    fs.writeFileSync(avatar, 'avatar-fixture');
    const uploaded = await realFetch(base + '/uploads/avatars/fixture.png');
    assert.equal(uploaded.status, 200);
    assert.equal(await uploaded.text(), 'avatar-fixture');
    assert.equal((await realFetch(base + '/src/models/db.js')).status, 404);
    assert.ok(fs.existsSync(path.join(temp, 'data', 'ctmc.db')));
    assert.ok(!fs.existsSync(path.join(temp, 'src', 'data')));
    const home = await realFetch(base + '/', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(home.headers.get('content-encoding'), 'gzip');
    const html = await home.text();
    const bundle = html.match(/src="([^"]+main.js)"/)[1];
    const asset = await realFetch(base + bundle, { headers: { 'Accept-Encoding': 'br' } });
    assert.match(asset.headers.get('cache-control'), /immutable/);
    assert.equal(asset.headers.get('content-encoding'), 'br');
    await asset.text();
    assert.equal((await realFetch(base + bundle.replace('js/main.js', 'models/db.js'))).status, 404);
    const login = await (await realFetch(base + '/login.html')).text();
    const widget = login.match(/src="([^"]+altcha\/widget.js)"/)[1];
    assert.equal((await realFetch(base + widget)).status, 200);
    const website = require(path.join(temp, 'src/models/website'));
    website.saveWebsiteContent({ ...website.defaults, downloadTitle: '</script><b>example</b>' });
    const downloads = await (await realFetch(base + '/downloads.html')).text();
    assert.ok(!downloads.includes('</script><b>example'));
    assert.equal(
      JSON.parse(downloads.match(/id="website-config">([^<]+)/)[1]).downloadTitle,
      '</script><b>example</b>',
    );
    console.log('PASS compressed assets, cache version, pinned widget and safe inline settings');

    assert.equal((await get('/api/admin/overview')).stats.total, 31);
    assert.equal((await get('/api/auth/me?overview=1')).overview.sessions, 1);
    const page = await get('/api/admin/users?q=TESTER&role=user&page=2');
    assert.equal(page.users.length, 10);
    assert.equal(page.total, 30);
    assert.ok(!JSON.stringify(page).includes('password_hash'));
    assert.equal((await get('/api/admin/users?q=%25')).total, 0);
    assert.equal((await realFetch(base + '/api/admin/backups', { method: 'POST', headers })).status, 403);
    const csrf = await get('/api/csrf-token');
    const backup = await realFetch(base + '/api/admin/backups', {
      method: 'POST',
      headers: { ...headers, 'X-CSRF-Token': csrf.csrfToken },
    });
    assert.equal(backup.status, 200);
    const file = (await backup.json()).file;
    const snapshot = new DatabaseSync(path.join(temp, 'data/backups', file), { readOnly: true });
    try {
      assert.equal(snapshot.prepare('SELECT COUNT(*) n FROM users').get().n, 31);
    } finally {
      snapshot.close();
    }
    console.log('PASS overview, filtering, pagination, CSRF and native backup');

    const bytes = zlib.gzipSync(
      nbt.writeUncompressed(nbt.comp({ Health: nbt.float(17), XpLevel: nbt.int(12) })),
    );
    const uuid = crypto.randomUUID();
    const name = Buffer.from('TestPlayer');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    const body = Buffer.concat([Buffer.from(uuid), Buffer.from([name.length]), name, length, bytes]);
    const sync = (payload, type = 'application/octet-stream', key = process.env.GAME_API_KEY) =>
      realFetch(base + '/api/inventory/sync', {
        method: 'POST',
        headers: { 'X-API-Key': key, 'Content-Type': type },
        body: payload,
      });
    assert.equal((await sync(body, undefined, 'invalid')).status, 403);
    assert.equal((await sync(body.subarray(0, -1))).status, 400);
    const binary = await sync(body);
    assert.equal(binary.status, 200);
    assert.equal((await binary.json()).synced, 1);
    assert.equal(model.inventoryStmts.getByUuid(uuid).xp_level, 12);
    const legacy = await sync(
      JSON.stringify({ players: [{ uuid, name: 'TestPlayer', datFile: bytes.toString('base64') }] }),
      'application/json',
    );
    assert.equal((await legacy.json()).synced, 1);
    assert.deepEqual(fs.readFileSync(path.join(temp, 'data/playerdata', uuid + '.dat')), bytes);
    console.log(
      'PASS binary inventory, malformed frames, worker NBT parsing, JSON compatibility and persistence',
    );

    let requests = 0;
    global.fetch = async () => {
      requests++;
      return Response.json({ online: true, players: { online: 5 }, icon: 'omit' });
    };
    const status = await Promise.all(Array.from({ length: 10 }, () => get('/api/status')));
    assert.equal(requests, 1);
    assert.equal(status[0].data.icon, undefined);
    website.saveWebsiteContent({ ...website.defaults, pingAddress: 'example.net' });
    await get('/api/status');
    assert.equal(requests, 2);
    if (browser) {
      const upstream = global.fetch;
      global.fetch = (url, options) =>
        String(url).startsWith(base) ? realFetch(url, options) : upstream(url, options);
      await browser.run(base, token, temp);
    }
    db.exec("INSERT INTO login_logs(user_id,created_at) VALUES(1,'2000-01-01')");
    process.env.LOG_ARCHIVE_DAYS = '365';
    model.pruneExpired();
    assert.equal(db.prepare('SELECT COUNT(*) n FROM login_logs_archive').get().n, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM login_logs').get().n, 0);
    const liveBackup = model.exportBuffer();
    model.settingsStmts.set('after_backup', 'uncommitted');
    model.restoreFromBuffer(liveBackup);
    db = await model.getDb();
    assert.equal(model.settingsStmts.get('after_backup'), null);
    assert.equal(model.inventoryStmts.getByUuid(uuid).xp_level, 12);
    model.restoreFromBuffer(fs.readFileSync(path.join(temp, 'data/backups', file)));
    db = await model.getDb();
    assert.equal(model.inventoryStmts.getByUuid(uuid), null);
    assert.equal(model.stmts.adminStats().total, 31);
    console.log('PASS status request merging, address changes and maintenance');
  } finally {
    global.fetch = realFetch;
    server?.close();
    server?.closeAllConnections();
    db?.close();
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
