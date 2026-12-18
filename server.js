const express = require('express');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// 简易 .env 加载（无额外依赖；已存在的环境变量优先）
try {
    const envPath = path.join(__dirname, '.env');
    if (fs.existsSync(envPath)) {
        for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
            const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
            if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
        }
    }
} catch (e) { /* 忽略 .env 加载错误 */ }

const { getDb } = require('./models/db');
const { getWebsiteContent } = require('./models/website');
const { xssSanitize, csrfProtect, csrfTokenHandler } = require('./middleware/security');
const { challengeHandler: altchaChallengeHandler } = require('./middleware/altcha');
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const gameRoutes = require('./routes/game');
const uploadRoutes = require('./routes/upload');
const inventoryRoutes = require('./routes/inventory');
const communityRoutes = require('./routes/community');

const app = express();
const PORT = process.env.PORT || 3000;

// ===== 安全中间件 =====

// Helmet：安全 HTTP 头（CSP、X-Frame-Options、X-XSS-Protection 等）
app.use(helmet({
    hsts: false,
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "cdnjs.cloudflare.com", "cdn.jsdelivr.net", "https://cdn.jsdelivr.net"],
            styleSrc: ["'self'", "'unsafe-inline'", "cdnjs.cloudflare.com", "cdn.jsdelivr.net", "fonts.googleapis.com"],
            fontSrc: ["'self'", "cdnjs.cloudflare.com", "fonts.gstatic.com"],
            imgSrc: ["'self'", "data:", "https:"],
            connectSrc: ["'self'", "https://api.mcstatus.io", "https://api.mcsrvstat.us"],
            frameSrc: ["'self'"],
            workerSrc: ["'self'", "blob:"],
            childSrc: ["'self'", "blob:"],
            frameAncestors: ["'none'"],
        }
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" }
}));

require('./middleware/assets').install(app);

// 全局速率限制（所有 API 路由）
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,   // 15 分钟
    max: 300,                    // 300 次请求
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: '请求过于频繁，请稍后再试' }
});

// 登录接口速率限制（更严格）
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,   // 15 分钟
    max: 10,                     // 10 次登录尝试
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: '登录尝试过于频繁，请15分钟后再试' },
    skipSuccessfulRequests: true // 成功后不计入限制
});

// Body 解析
app.post('/api/inventory/sync', (req,res,next) => {
    if (!require('./middleware/game-key').verifyGameKey(req)) return res.sendStatus(403);
    next();
}, express.raw({type:'application/octet-stream',limit:'10mb'}), express.json({limit:'10mb'}));
app.use(express.json({limit:'1mb'}));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
// XSS 清洗（跳过 inventory/sync，防止误伤 base64 数据）
app.use('/api', (req, res, next) => {
    if (req.path === '/inventory/sync') return next();
    xssSanitize(req, res, next);
});

// 认证引导端点（GET）：先于全局速率限制注册，避免被限流导致 CSRF / 人机验证初始化失败
app.get('/api/altcha/challenge', altchaChallengeHandler);
app.get('/api/csrf-token', csrfTokenHandler);

// API 速率限制
app.use('/api', apiLimiter);
app.use('/api', (req,res,next) => {res.set('Cache-Control','private, no-store');next();});
app.get('/api/status', async (req,res) => {
    try {
        const value = await require('./models/status').getStatus();
        res.set('Cache-Control','public, max-age=2').json(value);
    } catch {
        res.status(502).json({error:'状态服务暂时不可用'});
    }
});
app.get('/api/website', (req,res) => { res.set('Cache-Control','no-store'); res.json(getWebsiteContent()); });

// CSRF 校验：所有非只读的 /api 请求必须携带有效 CSRF Token
// （登录/注册等另有 ALTCHA 人机验证，此处为纵深防御）
// 仅放行游戏插件使用的 /api/inventory/sync（x-api-key 鉴权，非浏览器客户端）
app.use('/api', (req, res, next) => {
    const m = (req.method || '').toUpperCase();
    if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return next();
    if (req.path === '/inventory/sync') return next();
    return csrfProtect(req, res, next);
});

// 哈希资源由 middleware/assets.js 长期缓存，未版本化脚本与样式需重新校验。
function setStaticCacheHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const longCache = [ '.woff', '.woff2', '.ttf', '.otf', '.eot', '.svg'];
    const imageCache = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.avif', '.bmp'];

    if (longCache.includes(ext)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (imageCache.includes(ext)) {
        res.setHeader('Cache-Control', 'public, max-age=604800, must-revalidate');
    } else if (ext === '.css' || ext === '.js' || ext === '.mjs') {
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
}

// 只公开网站资源；禁止从项目根目录下载数据库、后端源码和配置。
const publicPages = new Set(['/', '/index.html', '/about.html', '/downloads.html', '/status.html', '/login.html', '/register.html', '/profile.html', '/admin.html', '/robots.txt', '/sitemap.xml', '/favicon.ico', '/fabulously-optimized.webp']);
app.use((req, res, next) => {
    let pathname;
    try { pathname = decodeURIComponent(req.path); } catch { return res.sendStatus(400); }
    if (pathname.startsWith('/api/')) return next();
    if (pathname.includes('\\') || pathname.split('/').some(part => part === '..' || part.startsWith('.'))) return res.sendStatus(403);
    const publicAsset = /^\/(css|js|images|vendor|public|uploads)\/.+\.(css|js|mjs|png|jpe?g|gif|webp|ico|avif|bmp|woff2?|ttf|otf|eot|svg|mrpack|zip)$/i.test(pathname);
    if (!publicPages.has(pathname) && !publicAsset) return res.sendStatus(404);
    next();
});

// 静态文件服务（禁用目录浏览）
app.use(express.static(path.join(__dirname), {
    dotfiles: 'deny',
    setHeaders: setStaticCacheHeaders
}));

// 禁止直接访问敏感文件
app.use((req, res, next) => {
    const blocked = ['.env', 'package.json', 'package-lock.json', 'data/ctmc.db', 'data/backups'];
    const reqPath = req.path.toLowerCase();
    if (blocked.some(b => reqPath.includes(b))) {
        return res.status(403).json({ error: '禁止访问' });
    }
    next();
});

// API 路由 + 登录速率限制
app.use('/api/auth/login', loginLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/game', gameRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/community', communityRoutes);

// SPA fallback
app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: '接口不存在' });
    }
    const filePath = path.join(__dirname, req.path);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        setStaticCacheHeaders(res, filePath);
        return res.sendFile(filePath);
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(__dirname, 'index.html'));
});

// 全局错误处理
app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) {
        console.error('[error]', err.message);
    }
    res.status(status).json({
        error: status >= 500 ? '服务器内部错误' : (err.publicMessage || err.message || '请求失败')
    });
});

// 启动
async function start() {
    await getDb();
    setInterval(() => {
        try { require('./models/db').pruneExpired(); }
        catch (error) { console.error('[maintenance]', error.message); }
    }, 15*60*1000).unref();
    app.listen(PORT, () => {
        console.log(`GCMC 服务器已启动: http://localhost:${PORT}`);
    });
}

if (require.main === module) start().catch(err => { console.error('启动失败:', err.message); process.exitCode = 1; });
module.exports = app;
