const crypto = require('crypto');
const { create } = require('altcha-lib/frameworks/express');
const { deriveKey } = require('altcha-lib/algorithms/pbkdf2');
const { loadOrCreate } = require('./keys');

// 自托管 PoW 人机验证（ALTCHA）
// 未配置密钥时持久化到 data/.secrets，保证重启/多进程使用一致密钥，避免“人机验证失败”偶发
const hmacSignatureSecret = loadOrCreate('altcha_sign', 'ALTCHA_HMAC_SIGN_SECRET');
const hmacKeySignatureSecret = loadOrCreate('altcha_key', 'ALTCHA_HMAC_KEY_SECRET');

const altcha = create({
    hmacSignatureSecret,
    hmacKeySignatureSecret,
    deriveKey,
    createChallengeParameters: () => ({
        algorithm: 'PBKDF2/SHA-256',
        cost: 10000,
        expiresAt: new Date(Date.now() + 600000), // 挑战 10 分钟有效
    }),
});

/**
 * ALTCHA 挑战生成端点处理器
 * GET /api/altcha/challenge
 */
const challengeHandler = altcha.challengeHandler;

/**
 * 人机验证校验中间件
 * 从 req.body.altcha 读取 payload 并验证；失败返回 403 中文提示
 */
function altchaMiddleware(req, res, next) {
    altcha.middleware()(req, res, (err) => {
        if (err) {
            return res.status(403).json({ error: '人机验证失败，请重试' });
        }
        next();
    });
}

module.exports = { challengeHandler, altchaMiddleware };