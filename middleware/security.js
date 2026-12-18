const crypto = require('crypto');
const { loadOrCreate } = require('./keys');

/**
 * 对字符串进行 SHA-256 哈希
 * @param {string} input - 输入
 * @returns {string} 64字符的十六进制哈希值
 */
function sha256(input) {
    return crypto.createHash('sha256').update(input).digest('hex');
}

// 用于 CSRF 签名的服务端密钥（env 优先；未配置时持久化到 data/.secrets，重启/多进程稳定）
const CSRF_SECRET = loadOrCreate('csrf', 'CSRF_SECRET');
const CSRF_TTL_MS = 30 * 60 * 1000; // 30 分钟

/**
 * XSS 输入清洗中间件
 * 递归清洗 req.body 中所有字符串字段，移除 HTML 标签和危险字符
 */
function xssSanitize(req, res, next) {
    if (req.body && typeof req.body === 'object') {
        sanitizeObject(req.body);
    }
    next();
}

function sanitizeObject(obj) {
    for (const key in obj) {
        // altcha 是 base64 编码的防伪 payload，属不透明数据，跳过清洗以避免损坏
        if (key === 'altcha') continue;
        if (typeof obj[key] === 'string') {
            obj[key] = stripHtml(obj[key]);
        } else if (typeof obj[key] === 'object' && obj[key] !== null) {
            sanitizeObject(obj[key]);
        }
    }
}

function stripHtml(str) {
    if (!str) return '';
    return str
        .replace(/<[^>]*>/g, '')           // 移除 HTML 标签
        .replace(/javascript:/gi, '')       // 移除 javascript: 协议
        .replace(/on\w+\s*=/gi, '')         // 移除 on* 事件处理器
        .replace(/&lt;script.*?&gt;.*?&lt;\/script&gt;/gi, '') // 移除编码后的 script
        .trim();
}

/**
 * 生成签名 CSRF Token（无状态，双提交校验）
 * 格式: base64url(签名).base64url(payload)，payload 含 nonce 与过期时间
 */
function generateCsrfToken() {
    const payload = Buffer.from(JSON.stringify({
        nonce: crypto.randomBytes(16).toString('hex'),
        exp: Date.now() + CSRF_TTL_MS
    })).toString('base64url');
    const signature = signCsrf(payload);
    return signature + '.' + payload;
}

function signCsrf(payload) {
    return crypto
        .createHmac('sha256', CSRF_SECRET)
        .update(payload)
        .digest('base64url');
}

/**
 * 校验 CSRF Token；校验签名与过期时间
 */
function verifyCsrfToken(token) {
    if (!token || typeof token !== 'string') return false;
    const dot = token.lastIndexOf('.');
    if (dot <= 0) return false;
    const signature = token.slice(0, dot);
    const payload = token.slice(dot + 1);
    const expected = signCsrf(payload);
    // 长度一致再做恒定时间比较，避免长度泄露
    const sigBuf = Buffer.from(signature, 'base64url');
    const expBuf = Buffer.from(expected, 'base64url');
    if (sigBuf.length !== expBuf.length) return false;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return false;
    try {
        const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
        return typeof data.exp === 'number' && data.exp > Date.now();
    } catch {
        return false;
    }
}

/**
 * CSRF 校验中间件（双提交）
 * 从请求头 X-CSRF-Token 或请求体 csrfToken 读取并校验
 */
function csrfProtect(req, res, next) {
    const token = req.headers['x-csrf-token'] || req.body?.csrfToken;
    if (!verifyCsrfToken(token)) {
        return res.status(403).json({ error: 'CSRF 校验失败，请刷新页面后重试' });
    }
    next();
}

/**
 * 恒定时间字符串比较（通过哈希后比较，避免长度与内容时序泄露）
 * 用于 API Key 校验
 */
function safeCompare(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string') return false;
    const ha = crypto.createHash('sha256').update(a).digest();
    const hb = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(ha, hb);
}

module.exports = {
    sha256,
    xssSanitize,
    stripHtml,
    safeCompare,
    generateCsrfToken,
    verifyCsrfToken,
    csrfTokenHandler: (req, res) => res.json({ csrfToken: generateCsrfToken() }),
    csrfProtect
};
