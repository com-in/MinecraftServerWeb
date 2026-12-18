const assert = require('node:assert/strict');
const fs = require('node:fs');
const cp = require('node:child_process');
const app = require('../server');

async function main() {
    for (const name of fs.readdirSync('public/js').filter(name => name.endsWith('.js'))) {
        const result = cp.spawnSync(process.execPath, ['--input-type=module', '--check'], {
            input: fs.readFileSync(`public/js/${name}`, 'utf8'), encoding: 'utf8'
        });
        assert.equal(result.status, 0, `${name}: ${result.stderr}`);
    }
    console.log('PASS frontend module syntax');
    const classes = new Set(['authed', 'light-theme']);
    let onClick;
    global.document = {
        documentElement: {
            classList: { remove: (...names) => names.forEach(name => classes.delete(name)), add: name => classes.add(name) },
            style: {}
        },
        getElementById: () => ({ querySelector: () => ({}), setAttribute() {}, addEventListener: (_, callback) => { onClick = callback; } })
    };
    global.localStorage = { getItem: () => 'light', setItem() {} };
    global.window = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
    const theme = await import(`data:text/javascript;base64,${Buffer.from(fs.readFileSync('public/js/theme.js', 'utf8')).toString('base64')}`);
    theme.initTheme(); theme.bindThemeToggle(); onClick();
    assert.ok(classes.has('authed'));
    assert.ok(classes.has('dark-theme'));
    assert.ok(!classes.has('light-theme'));
    console.log('PASS theme preserves authentication classes');
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    try {
        const base = `http://127.0.0.1:${server.address().port}`;
        for (const url of ['/', '/status.html', '/downloads.html', '/login.html', '/css/style.css', '/js/theme.js', '/images/mc-items/golden_carrot.png', '/images/items/anvil.png', '/public/images/items/anvil.png', '/robots.txt', '/sitemap.xml', '/favicon.ico']) {
            const response = await fetch(base + url);
            assert.equal(response.status, 200, url);
            await response.arrayBuffer();
        }
        for (const url of ['/server.js', '/src/models/db.js', '/src/routes/admin.js', '/.local/logs/dom_dump.txt', '/docs/PERFORMANCE.md', '/deploy/local/CNAME', '/models/db.js', '/package.json', '/data/ctmc.db', '/.env', '/node_modules/express/package.json', '/data/backups/test.zip']) {
            const response = await fetch(base + url);
            assert.ok([403, 404].includes(response.status), url);
            await response.arrayBuffer();
        }
        console.log('PASS public assets accessible; backend files protected');
    } finally {
        server.close();
        if (server.closeAllConnections) server.closeAllConnections();
    }
}
main().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
