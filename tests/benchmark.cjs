const fs = require('fs'),
  os = require('os'),
  p = require('path'),
  M = require('module'),
  crypto = require('crypto');
const temp = fs.mkdtempSync(p.join(os.tmpdir(), 'gcmc-perf-')),
  f = p.join(temp, 'src/models/db.js'),
  m = new M(f, module);
m.filename = f;
m.paths = M._nodeModulePaths(process.cwd());
const req = m.require.bind(m);
m.require = (n) =>
  n === '../middleware/security'
    ? { sha256: (v) => crypto.createHash('sha256').update(v).digest('hex') }
    : req(n);
process.env.ADMIN_PASSWORD = crypto.randomUUID();
m._compile(fs.readFileSync(process.argv[2] || 'src/models/db.js', 'utf8'), f);
function bench(name, fn, n = 50) {
  for (let i = 0; i < 3; i++) fn();
  const a = [];
  for (let i = 0; i < n; i++) {
    let t = performance.now();
    fn();
    a.push(performance.now() - t);
  }
  a.sort((a, b) => a - b);
  console.log(name, ...[0.5, 0.95].map((q) => a[Math.floor(q * n)].toFixed(3)));
}
(async () => {
  const api = m.exports,
    db = await api.getDb();
  try {
    db.exec(`BEGIN;
WITH RECURSIVE n(x) AS (VALUES(2) UNION ALL SELECT x+1 FROM n WHERE x<10000) INSERT INTO users(username,email,password_hash) SELECT 'Player'||x,'player'||x||'@example.invalid','fixture' FROM n;
WITH RECURSIVE n(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM n WHERE x<100000) INSERT INTO sessions(user_id,token_hash,expires_at) SELECT x%10000+1,printf('%064d',x),'2099-01-01' FROM n;
INSERT INTO activity_logs(user_id,action,detail) SELECT user_id,'login','fixture' FROM sessions;
COMMIT;`);
    const token = '1'.padStart(64, '0');
    console.log(
      'index',
      db
        .prepare(
          "EXPLAIN QUERY PLAN SELECT id FROM sessions WHERE token_hash=? AND revoked=0 AND expires_at>datetime('now','localtime')",
        )
        .get(token).detail,
    );
    bench('session', () => api.sessionStmts.isTokenRevoked(token));
    bench('log page', () => api.communityStmts.logPage('activity_logs', 2, 1));
    const all = () =>
      JSON.stringify({ users: api.stmts.findAll().map((u) => ({ ...u, mc_bound_count: 0 })) });
    if (api.stmts.page) {
      bench('admin stats', api.stmts.adminStats, 20);
      const paged = () => JSON.stringify(api.stmts.page({ page: 1 }));
      bench('one page', paged, 20);
      console.log('bytes', Buffer.byteLength(paged()));
    } else {
      bench('all users', all, 12);
      console.log('bytes', Buffer.byteLength(all()));
    }
    const items = Array.from({ length: 25 }, (_, slot) => ({ slot, id: 'minecraft:stone', count: 32 }));
    let k = 0;
    const sync = () => {
      k++;
      for (let i = 0; i < 30; i++)
        api.inventoryStmts.upsert('sample' + i, 'Player' + i, { items, xpTotal: k });
    };
    if (api.atomic) {
      db.exec('PRAGMA journal_mode=DELETE');
      bench('30 together DELETE', () => api.atomic(sync), 12);
      db.exec('PRAGMA journal_mode=WAL');
      bench('30 together WAL', () => api.atomic(sync), 12);
      db.exec('PRAGMA journal_mode=DELETE');
    } else bench('30 individual', sync, 12);
  } finally {
    db.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})();
