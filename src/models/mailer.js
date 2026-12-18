// ===== 邮件发送器（SMTP 配置可动态从 settings 读取，未设置时回退到环境变量） =====
const nodemailer = require('nodemailer');
const { settingsStmts } = require('./db');

// SMTP 相关设置项前缀（后台通用设置列表会过滤掉这些键）
const SMTP_PREFIX = 'smtp_';
const SMTP_KEYS = ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_pass', 'smtp_from', 'smtp_provider', 'smtp_api_url', 'smtp_api_token'];

// 读取单个配置项：优先 DB，其次环境变量
function sget(key) {
    const v = settingsStmts.get(key);
    if (v != null && String(v).trim() !== '') return v;
    const envMap = {
        smtp_provider: process.env.MAIL_PROVIDER,
        smtp_host: process.env.SMTP_HOST,
        smtp_port: process.env.SMTP_PORT,
        smtp_user: process.env.SMTP_USER,
        smtp_pass: process.env.SMTP_PASS,
    };
    return envMap[key] ?? '';
}

// 获取完整 SMTP 配置；mask=true 时返回给前端（不暴露密码明文，仅返回 hasPass 标记）
function getSmtpConfig(mask = true) {
    const cfg = {
        provider: sget('smtp_provider') || 'api',
        apiUrl: sget('smtp_api_url'),
        apiToken: mask ? '' : sget('smtp_api_token'),
        hasApiToken: !!sget('smtp_api_token'),
        host: sget('smtp_host') || 'smtp.example.com',
        port: parseInt(sget('smtp_port') || '587', 10) || 587,
        secure: sget('smtp_secure') === '1' || sget('smtp_secure') === 'true',
        user: sget('smtp_user'),
        pass: sget('smtp_pass'),
        from: sget('smtp_from') || '"GCMC" <noreply@GCMC.local>',
    };
    if (mask) {
        // 不返回掩码串（避免前端误填/误存星号），只标记是否已配置密码
        cfg.pass = '';
        cfg.hasPass = !!sget('smtp_pass');
    }
    return cfg;
}

// 根据当前配置构建 transport 并发信
function sendMail({ to, subject, text, html, senderName, senderAddress }) {
    if (getSmtpConfig(false).provider === 'api') {
        return sendApi('', { to, title: subject, msg: html || text, type: html ? 'html' : 'text', ...(senderName ? { name: senderName } : {}), ...(senderAddress ? { from: senderAddress } : {}) });
    }
    const cfg = getSmtpConfig(false);
    const transport = nodemailer.createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        // 未配置账号时不对 SMTP 做 AUTH，用于裸中继/测试场景
        auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
    });
    const from = senderName ? { name: senderName, address: senderAddress || cfg.from.match(/<([^<>]+)>/)?.[1] || cfg.from } : cfg.from;
    return transport.sendMail({ from, to, subject, text, html });
}

// Mail Studio 模板接口；Token 只在服务端读取，不回传浏览器。
async function sendApi(template, body) {
    const cfg = getSmtpConfig(false);
    if (!cfg.apiToken.trim()) throw new Error('请先在后台保存邮件 API Key');
    if (!cfg.apiUrl.trim()) throw new Error('请先在后台保存邮件服务地址');
    let url;
    try { url = new URL(cfg.apiUrl); } catch { throw new Error('邮件 API 地址无效'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('邮件 API 地址无效');
    url.pathname = url.pathname.replace(/\/$/, '') + '/api/v1/mail/send' + (template ? '/template/' + encodeURIComponent(template) : '');
    try {
        const response = await fetch(url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(65000),
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiToken },
            body: JSON.stringify(body),
        });
        const result = await response.json().catch(() => { throw Object.assign(new Error('邮件接口返回格式异常，发送结果未确认，请先检查收件箱'), { deliveryUnknown: true }); });
        if (!response.ok || String(result.code) !== '200') {
            const hints = { 400: '邮件模板变量或发件配置无效', 403: '邮件 API Token 无效或已撤销', 404: '邮件 API 或验证码模板不存在', 429: '邮件服务请求过多，请稍后重试' };
            throw new Error(hints[response.status] || '邮件 API 发送失败，请检查邮件服务');
        }
        return result;
    } catch (err) {
        if (/TimeoutError|AbortError/.test(err.name)) throw Object.assign(new Error('邮件服务响应超时，发送结果未确认，请先检查收件箱，勿立即重复发送'), { deliveryUnknown: true });
        if (err instanceof TypeError) throw Object.assign(new Error('邮件服务连接中断，发送结果未确认，请先检查收件箱或联系管理员'), { deliveryUnknown: true });
        throw err;
    }
}
function sendVerification({ to, code, username }) {
    if (getSmtpConfig(false).provider === 'api') {
        return sendApi('verification_code', { to, from: 'noreply@acmcdev.top', name: 'GoldenCarrotMC Verification', title: 'GCMC 邮箱验证码', data: { account: username, code, minute: '10' } });
    }
    return sendMail({ to, senderName: 'GoldenCarrotMC Verification', senderAddress: 'noreply@acmcdev.top', subject: 'GCMC 邮箱验证码', text: `你的验证码是: ${code}，有效期 10 分钟。`, html: buildEmailHtml({ subject: 'GCMC 邮箱验证码', customerName: username, message: '请在网站输入验证码，有效期 10 分钟，请勿转发。', highlightTitle: '验证码', highlightHtml: String(code).replace(/[^0-9]/g, '') }) });
}

// ===== 品牌邮件 HTML 模板 =====
// 参考客服支持样式：清晰分层（头部品牌 / 正文 / 结语），不含温馨提示、工单号等客服专属内容
function buildEmailHtml({ brand = 'GCMC', subject = '', customerName = '', message = '', highlightTitle = '', highlightHtml = '' }) {
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const safeBrand = esc(brand);
    const safeName = esc(customerName || '用户');
    const safeMsg = message || '';
    const highlight = highlightTitle || highlightHtml
        ? `<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0; background-color:#f8fafc; border-radius:6px; border-left:4px solid #0073e6;">
                <tr>
                    <td style="padding:16px 20px; font-size:14px; color:#1a2634; line-height:1.6;">
                        ${highlightTitle ? `<strong>${esc(highlightTitle)}：</strong>` : ''} ${highlightHtml}
                    </td>
                </tr>
            </table>`
        : '';
    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${esc(subject)}</title>
</head>
<body style="margin:0; padding:0; background-color:#f5f7fa; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f5f7fa; padding:30px 0;">
        <tr>
            <td align="center">
                <table width="600" cellpadding="0" cellspacing="0" border="0" style="max-width:600px; width:100%; background-color:#ffffff; border-radius:8px; box-shadow:0 2px 8px rgba(0,0,0,0.06);">
                    <tr>
                        <td style="padding:30px 30px 20px 30px; border-bottom:1px solid #eaedf2;">
                            <table width="100%" cellpadding="0" cellspacing="0" border="0">
                                <tr>
                                    <td style="font-size:22px; font-weight:600; color:#1a2634;">${safeBrand}</td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                    <tr>
                        <td style="padding:30px 30px 20px 30px;">
                            <p style="margin:0 0 18px 0; font-size:16px; color:#1a2634; line-height:1.6;">尊敬的 ${safeName}，</p>
                            <p style="margin:0 0 18px 0; font-size:15px; color:#33475b; line-height:1.7;">${safeMsg}</p>
                            ${highlight}
                            <p style="margin:20px 0 6px 0; font-size:15px; color:#33475b; line-height:1.7;">感谢您对我们的信任与支持！</p>
                        </td>
                    </tr>
                    <tr>
                        <td style="padding:20px 30px 30px 30px; border-top:1px solid #eaedf2;">
                            <table width="100%" cellpadding="0" cellspacing="0" border="0">
                                <tr>
                                    <td style="font-size:13px; color:#8a9aa8; vertical-align:bottom;">${safeBrand}</td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>`;
}

// 将底层 SMTP 错误翻译为对管理员友好的中文提示
function friendlySmtpError(err) {
    const msg = (err && (err.message || err.response)) || String(err);
    if (/wrong version number|SSL routines|tls_validate|self signed|unable to verify|CERT_NOT_YET_VALID/i.test(msg)) {
        return 'SMTP 加密握手失败：加密方式与端口不匹配（端口 465 选 SSL/TLS，端口 587/25 选 STARTTLS/明文），请检查后重试';
    }
    if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|connect /i.test(msg)) {
        return '无法连接 SMTP 服务器，请检查服务器地址与端口是否正确、网络是否可达';
    }
    if (/STARTTLS|530 |Must issue a STARTTLS/i.test(msg)) {
        return '服务器要求先启用加密：请把加密方式改为 STARTTLS/明文（587），或改用 465 的 SSL/TLS';
    }
    if (/535 |534 |auth|login|credentials|AUTH/i.test(msg)) {
        return 'SMTP 认证失败：请检查用户名与密码（邮箱需使用授权码，而非登录密码）';
    }
    return msg;
}

// 保存 SMTP 配置：仅保存传入且非掩码的字段，返回是否发生变更
function saveSmtpConfig(fields) {
    const defs = {
        smtp_provider: '邮件发送方式',
        smtp_api_url: 'Mail Studio API 地址',
        smtp_api_token: 'Mail Studio API Token',
        smtp_host: 'SMTP 服务器地址',
        smtp_port: 'SMTP 端口',
        smtp_secure: '是否使用 SSL/TLS（1 或 空）',
        smtp_user: 'SMTP 用户名',
        smtp_pass: 'SMTP 密码',
        smtp_from: '发件人地址（含显示名，如："GCMC" <noreply@example.com>）',
    };
    let changed = false;
    for (const key of SMTP_KEYS) {
        if (!(key in fields)) continue;
        let val = fields[key];
        // 密码：仅当提供了非空的新密码才更新，留空/缺省表示保持原密码
        if ((key === 'smtp_pass' || key === 'smtp_api_token')) {
            if (typeof val !== 'string' || val.trim() === '') continue;
            if (key === 'smtp_api_token') val = val.trim();
        }
        settingsStmts.set(key, String(val ?? ''), defs[key]);
        changed = true;
    }
    return changed;
}

module.exports = { sendVerification, SMTP_KEYS, SMTP_PREFIX, getSmtpConfig, sendMail, buildEmailHtml, saveSmtpConfig, sget, friendlySmtpError };