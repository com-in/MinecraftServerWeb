// Used only against the temporary application created by performance-regression.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');

function check() {
  const $ = (id) => document.getElementById(id);
  const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
  async function wait(test, label) {
    for (let i = 0; i < 100; i++) {
      if (test()) return;
      await pause();
    }
    throw new Error(label);
  }
  window.addEventListener('error', (e) => (document.body.dataset.problem = e.message));
  window.addEventListener('unhandledrejection', (e) => (document.body.dataset.problem = e.reason?.message));
  document.addEventListener('DOMContentLoaded', async () => {
    try {
      if (location.pathname === '/login.html') {
        await wait(() => typeof $('altcha-widget')?.verify === 'function', 'widget');
        document.body.dataset.step = 'widget';
        const result = await $('altcha-widget').verify();
        if (!result?.payload) throw new Error('challenge');
        $('mode-register').click();
        await wait(() => $('altcha-register-widget'), 'switch mode');
      } else if (location.pathname === '/admin.html') {
        await wait(() => $('ov-total').textContent === '31', 'overview');
        document.querySelector('.admin-nav-item[data-tab="users"]').click();
        await wait(() => document.querySelectorAll('#user-tbody tr').length === 20, 'user page');
        $('user-next').click();
        await wait(() => document.querySelectorAll('#user-tbody tr').length === 11, 'next page');
        document.querySelector('.admin-nav-item[data-tab="tickets"]').click();
        await wait(
          () => performance.getEntriesByType('resource').some((r) => r.name.includes('/community/tickets')),
          'tickets',
        );
      } else if (location.pathname === '/profile.html') {
        await wait(() => $('workspace-state').hidden && $('ov-sessions').textContent === '1', 'profile');
        document.querySelector('.profile-menu [data-page="notifications"]').click();
        await wait(
          () =>
            performance.getEntriesByType('resource').some((r) => r.name.includes('/community/notifications')),
          'notifications',
        );
      } else if (location.pathname === '/status.html') {
        await wait(() => window.Chart?.getChart('player-chart'), 'chart');
      }
      await document.fonts.ready;
      if (!document.fonts.check('900 16px "Font Awesome 6 Free"')) throw new Error('font');
      document.body.dataset.check = 'ok';
    } catch (e) {
      document.body.dataset.problem = String(e.message);
    }
  });
}

exports.inject = (root) => {
  const entry = path.join(root, 'server.js');
  fs.writeFileSync(
    entry,
    fs
      .readFileSync(entry, 'utf8')
      .replace(
        'const app = express();',
        "const app = express(); app.get('/wait.png', (req,res) => setTimeout(()=>res.sendStatus(204),2800));",
      ),
  );
  for (const name of ['admin', 'login', 'profile', 'status']) {
    const file = path.join(root, 'public', name + '.html');
    const bootstrap =
      '<img hidden src="/wait.png"><script>if(location.hash.startsWith("#session=")){localStorage.setItem("ctmc_token",location.hash.slice(9));history.replaceState(null,"",location.pathname)}(' +
      check.toString() +
      ')()</script>';
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('</body>', bootstrap + '</body>'));
  }
};
exports.run = async (base, token, temp) => {
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'web-ui-'));
  const browser = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  try {
  for (const page of ['login', 'profile', 'admin', 'status']) {
    const url =
      base + '/' + page + '.html' + (['profile', 'admin'].includes(page) ? '#session=' + token : '');
    const { stdout } = await promisify(execFile)(
      browser,
      ['--headless', '--disable-gpu', '--no-first-run', '--user-data-dir=' + profile, '--dump-dom', url],
      { windowsHide: true, maxBuffer: 3000000, timeout: 22000 },
    ).catch(() => {
      throw new Error(page + ' browser process timed out or failed');
    });
    const body = stdout.match(/<body[^>]*>/)?.[0] || '';
    if (!body.includes('data-check="ok"') || body.includes('data-problem'))
      throw new Error(page + ' ' + body);
    console.log('PASS browser ' + page);
  }
  } finally {
    fs.rmSync(profile, {recursive:true,force:true,maxRetries:5});
  }
};
