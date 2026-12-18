const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { getWebsiteContent } = require('../models/website');
const root = path.join(__dirname, '..', '..', 'public');

// One release hash covers relative ES module imports and CSS font references.
const files = new Map();
for (const directory of [
  'js',
  'css',
  'vendor/fontawesome/css',
  'vendor/fontawesome/webfonts',
  'vendor/chartjs',
]) {
  for (const name of fs.readdirSync(path.join(root, directory)).sort()) {
    if (!/\.(js|css|woff2|ttf)$/.test(name)) continue;
    if (directory.startsWith('vendor/fontawesome') && !name.startsWith('site')) continue;
    const relative = directory + '/' + name;
    files.set(relative, path.join(root, relative));
  }
}
files.set('vendor/altcha/widget.js', path.join(path.dirname(require.resolve('altcha')), 'altcha.min.js'));
files.set('vendor/altcha/zh-cn.js', path.join(path.dirname(require.resolve('altcha')), '../i18n/zh-cn.js'));
const hash = crypto.createHash('sha256');
for (const [name, file] of files) hash.update(name).update(fs.readFileSync(file));
const prefix = '/assets/' + hash.digest('hex').slice(0, 20) + '/';

function install(app) {
  const compress = require('compression')({ threshold: 512 });
  app.use('/assets', compress);
  app.get('/assets/:version/*', (req, res) => {
    const file = files.get(req.params[0]);
    if (!file || !/^[a-f0-9]{20}$/.test(req.params.version)) return res.sendStatus(404);
    const current = req.path.startsWith(prefix);
    res.sendFile(file, { immutable: current, maxAge: current ? '365d' : 0 });
  });
  app.get('/register.html', (req, res) => res.redirect(302, '/login.html#register'));
  const pages = new Map();
  for (const page of ['index', 'status', 'about', 'downloads', 'profile', 'admin', 'login']) {
    const html = fs
      .readFileSync(path.join(root, page + '.html'), 'utf8')
      .replace(
        /(["'])(?:\.\/)?((?:css|js|vendor)\/[\w./-]+\.(?:js|css))(?:\?[^"']*)?\1/g,
        (all, quote, file) => (files.has(file) ? quote + prefix + file + quote : all),
      );
    pages.set('/' + page + '.html', html);
  }
  pages.set('/', pages.get('/index.html'));
  app.get([...pages.keys()], compress, (req, res, next) => {
    let html = pages.get(req.path);
    if (!html) return next();
    if (req.path === '/downloads.html') {
      const data = JSON.stringify(getWebsiteContent()).replaceAll('<', '\\u003c');
      html = html.replace(
        '</head>',
        () => '<script type="application/json" id="website-config">' + data + '</script></head>',
      );
    }
    res.set('Cache-Control', 'no-store').type('html').send(html);
  });
  app.use(['/css', '/js', '/vendor'], compress);
}
module.exports = { install, prefix };
