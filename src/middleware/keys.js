const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/**
 * 稳定密钥加载器
 * - 环境变量优先生效（部署规范：密钥一律走 .env）
 * - 未配置时生成随机密钥并持久化到 data/.secrets（已 gitignore），
 *   保证同一台机器上的进程重启 / 多 Worker 共享同一密钥，
 *   避免“随机密钥随进程不同”导致 CSRF / 人机验证 / JWT 偶发失败
 */
const SECRETS_FILE = path.join(__dirname, '..', '..', 'data', '.secrets');

function loadOrCreate(namespace, envKey) {
    if (process.env[envKey]) return process.env[envKey];
    try {
        const dir = path.join(__dirname, '..', '..', 'data');
        fs.mkdirSync(dir, { recursive: true });
        let store = {};
        try {
            store = JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8'));
        } catch (e) { /* 首次运行尚无文件 */ }
        if (store[namespace]) return store[namespace];
        const secret = crypto.randomBytes(32).toString('hex');
        store[namespace] = secret;
        fs.writeFileSync(SECRETS_FILE, JSON.stringify(store, null, 2), { mode: 0o600 });
        return secret;
    } catch (e) {
        return crypto.randomBytes(32).toString('hex');
    }
}

module.exports = { loadOrCreate };