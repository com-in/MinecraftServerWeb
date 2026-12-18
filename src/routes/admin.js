const { validGameKey } = require('../middleware/game-key');
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const tasks = require('../models/tasks');
const { stmts, activityStmts, settingsStmts, gameStmts, exportBuffer, restoreFromBuffer } = require('../models/db');
const { getSmtpConfig, saveSmtpConfig, sendVerification, friendlySmtpError, SMTP_PREFIX } = require('../models/mailer');
const { authRequired, adminRequired, getClientIp } = require('../middleware/auth');
const { sha256 } = require('../middleware/security');

const { KEY: WEBSITE_KEY, getWebsiteContent, saveWebsiteContent } = require('../models/website');
const router = express.Router();

// ===== 数据备份目录 =====
const backupsDir = path.join(__dirname, '..', '..', 'data', 'backups');
if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
}
// 恢复上传：仅接受 .db 备份文件，存储到内存
const backupUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 200 * 1024 * 1024 }, // 200MB
    fileFilter: (req, file, cb) => {
        if (/\.db$/i.test(path.extname(file.originalname || ''))) cb(null, true);
        else cb(new Error('仅支持 .db 数据库备份文件'));
    }
});

function backupTimestamp() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${require("node:crypto").randomUUID()}`;
}

router.use(authRequired, adminRequired);

function logActivity(userId, action, detail, req) {
    activityStmts.addActivity(userId, action, detail, getClientIp(req));
}

// GET /api/admin/users
router.get('/users', (req, res) => {
    res.json(stmts.page(req.query));
});

router.get('/overview', tasks.route(async (req, res) => {
    const backups = await listBackups().catch(() => []);
    const user = stmts.findById(req.user.id);
    if (!user || user.role !== 'admin' || user.status !== 'active') return res.sendStatus(403);
    res.json({user, stats:stmts.adminStats(), summary:require('../models/db').summary(user.id,true),
        backups:backups.slice(0,5)});
}));

// GET /api/admin/users/:id
router.get('/users/:id', (req, res) => {
    const user = stmts.findById(req.params.id);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    res.json({ user });
});

// PUT /api/admin/users/:id/role
router.put('/users/:id/role', (req, res) => {
    const { role } = req.body;
    const targetId = parseInt(req.params.id);
    if (!role || !['user', 'admin'].includes(role)) {
        return res.status(400).json({ error: '角色值无效' });
    }
    const user = stmts.findById(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    if (targetId === req.user.id) return res.status(400).json({ error: '不能修改自己的角色' });

    stmts.updateRole(role, targetId);
    logActivity(req.user.id, 'admin_change_role', `修改用户 ${user.username} 角色为 ${role}`, req);
    res.json({ message: `已将用户 ${user.username} 的角色修改为 ${role === 'admin' ? '管理员' : '普通用户'}` });
});

// PUT /api/admin/users/:id/ban
router.put('/users/:id/ban', (req, res) => {
    const targetId = parseInt(req.params.id);
    const { reason } = req.body;
    if (targetId === req.user.id) return res.status(400).json({ error: '不能封禁自己的账号' });

    const user = stmts.findById(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    if (user.status === 'banned') return res.status(400).json({ error: '该用户已被封禁' });

    stmts.banUser(targetId, reason || '管理员封禁');
    logActivity(req.user.id, 'admin_ban', `封禁用户 ${user.username}，原因: ${reason || '管理员封禁'}`, req);
    res.json({ message: `已封禁用户 ${user.username}`, reason: reason || '管理员封禁' });
});

// PUT /api/admin/users/:id/unban
router.put('/users/:id/unban', (req, res) => {
    const targetId = parseInt(req.params.id);
    const user = stmts.findById(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    if (user.status !== 'banned') return res.status(400).json({ error: '该用户未被封禁' });

    stmts.unbanUser(targetId);
    logActivity(req.user.id, 'admin_unban', `解封用户 ${user.username}`, req);
    res.json({ message: `已解封用户 ${user.username}` });
});

// POST /api/admin/users/:id/reset-password
router.post('/users/:id/reset-password', tasks.route(async (req, res) => {
    const targetId = parseInt(req.params.id);
    const user = stmts.findById(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });

    const newPassword = generateRandomPassword(10);
    // 服务端 SHA256 → bcrypt，与客户端 SHA256 传输保持一致
    const sha256Password = sha256(newPassword);
    const newHash = await tasks.hash(sha256Password);
    stmts.updatePassword(newHash, targetId);
    logActivity(req.user.id, 'admin_reset_password', `重置用户 ${user.username} 密码`, req);

    res.json({ message: `已重置用户 ${user.username} 的密码`, newPassword });
}));

// DELETE /api/admin/users/:id
router.delete('/users/:id', (req, res) => {
    const targetId = parseInt(req.params.id);
    if (targetId === req.user.id) return res.status(400).json({ error: '不能删除自己的账号' });

    const user = stmts.findById(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });

    try {
        stmts.deleteById(targetId);
    } catch (error) {
        if (error.errcode === 787) return res.status(409).json({error:'该用户仍有关联记录，请先处理相关工单或改用封禁'});
        throw error;
    }
    logActivity(req.user.id, 'admin_delete', `删除用户 ${user.username}`, req);
    res.json({ message: `已删除用户 ${user.username}` });
});

// POST /api/admin/users/:id/unlock
router.post('/users/:id/unlock', (req, res) => {
    const targetId = parseInt(req.params.id);
    const user = stmts.findByIdFull(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    if (!user.locked_until) return res.status(400).json({ error: '该账号未被锁定' });

    stmts.unlockAccount(targetId);
    logActivity(req.user.id, 'admin_unlock', `解锁用户 ${user.username}`, req);
    res.json({ message: `已解锁用户 ${user.username}` });
});

// POST /api/admin/users  创建用户
router.post('/users', tasks.route(async (req, res) => {
    const { username, email, password, nickname, role, emailVerified } = req.body;
    if (!username || !email || !password) {
        return res.status(400).json({ error: '用户名、邮箱、密码不能为空' });
    }
    if (username.length < 2 || username.length > 20) {
        return res.status(400).json({ error: '用户名长度需在 2-20 个字符之间' });
    }
    if (!/^[a-zA-Z0-9_\u4e00-\u9fa5]+$/.test(username)) {
        return res.status(400).json({ error: '用户名只能包含字母、数字、下划线和中文' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: '邮箱格式不正确' });
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
        return res.status(400).json({ error: '密码长度需在 6-128 字符之间' });
    }
    if (stmts.findByUsername(username)) {
        return res.status(409).json({ error: '用户名已被注册' });
    }
    if (stmts.findByEmail(email)) {
        return res.status(409).json({ error: '邮箱已被注册' });
    }
    const finalRole = (role === 'admin') ? 'admin' : 'user';
    const passwordHash = await tasks.hash(password);
    if (stmts.findByUsername(username) || stmts.findByEmail(email)) return res.status(409).json({error:'用户名或邮箱已被注册'});
    const userId = stmts.insert(username, email, passwordHash, nickname || '', finalRole);
    if (emailVerified) {
        stmts.setEmailVerified(userId);
    }
    logActivity(req.user.id, 'admin_create_user', `创建用户 ${username} (${finalRole})`, req);
    res.json({ message: `已创建用户 ${username}`, userId });
}));

// PUT /api/admin/users/:id/email-verified  切换邮箱验证状态
router.put('/users/:id/email-verified', (req, res) => {
    const targetId = parseInt(req.params.id);
    const { verified } = req.body;
    const user = stmts.findById(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    if (verified) {
        stmts.setEmailVerified(targetId);
        logActivity(req.user.id, 'admin_verify_email', `标记用户 ${user.username} 邮箱已验证`, req);
        res.json({ message: `已将 ${user.username} 邮箱标记为已验证` });
    } else {
        stmts.setEmailUnverified(targetId);
        logActivity(req.user.id, 'admin_unverify_email', `标记用户 ${user.username} 邮箱未验证`, req);
        res.json({ message: `已将 ${user.username} 邮箱标记为未验证` });
    }
});

// POST /api/admin/users/:id/disable-2fa  移除 2FA
router.post('/users/:id/disable-2fa', (req, res) => {
    const targetId = parseInt(req.params.id);
    const user = stmts.findById(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    if (!user.totp_enabled) return res.status(400).json({ error: '该用户未启用 2FA' });

    stmts.updateTotp('', 0, targetId);
    logActivity(req.user.id, 'admin_disable_2fa', `移除用户 ${user.username} 的 2FA`, req);
    res.json({ message: `已移除 ${user.username} 的 2FA` });
});

// PUT /api/admin/users/:id/password  管理员修改密码（不使用 reset 随机密码）
router.put('/users/:id/password', tasks.route(async (req, res) => {
    const targetId = parseInt(req.params.id);
    const { password } = req.body;
    const user = stmts.findById(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
        return res.status(400).json({ error: '密码长度需在 6-128 字符之间' });
    }
    const newHash = await tasks.hash(password);
    stmts.updatePassword(newHash, targetId);
    logActivity(req.user.id, 'admin_set_password', `修改用户 ${user.username} 密码`, req);
    res.json({ message: `已修改 ${user.username} 的密码` });
}));

// GET /api/admin/users/:id/inventory-bindings  管理员查看用户绑定的所有游戏账号
router.get('/users/:id/inventory-bindings', (req, res) => {
    const targetId = parseInt(req.params.id);
    const user = stmts.findById(targetId);
    if (!user) return res.status(404).json({ error: '用户不存在' });
    const bindings = gameStmts.getUserBound(targetId) || [];
    res.json({
        username: user.username,
        bindings: bindings.map(b => ({
            game_username: b.game_username,
            uuid: b.uuid || null,
            bound_at: b.bound_at || null,
        })),
    });
});

// 敏感设置项：不允许明文回显，留空表示保持原值（避免误清空与日志泄露）
const SECRET_SETTING_KEYS = new Set(['game_api_key']);

router.get('/website', (req,res) => { res.set('Cache-Control','no-store'); res.json(getWebsiteContent()); });
router.put('/website', (req,res,next) => {
    try { const content=saveWebsiteContent(req.body); res.json({message:'网站内容已保存',content}); }
    catch (err) { next(err); }
});

// GET /api/admin/settings
router.get('/settings', (req, res) => {
    const all = settingsStmts.getAll().filter(setting => !setting.key.startsWith('daily_reward') && setting.key !== WEBSITE_KEY);
    const result = {};
    // SMTP 配置由专门的 /api/admin/smtp-config 管理，不显示在通用设置列表中以避免误改与明文密码回显
    all.filter(s => !s.key.startsWith(SMTP_PREFIX)).forEach(s => {
        const row = { key: s.key, value: s.value, description: s.description };
        if (SECRET_SETTING_KEYS.has(s.key)) {
            // 敏感项：不回显明文，仅标记是否已配置
            row.isSecret = true;
            row.value = '';
            row.hasValue = validGameKey(process.env.GAME_API_KEY || s.value);
            if (process.env.GAME_API_KEY) row.description = '由环境变量 GAME_API_KEY 管理，后台无法修改';
            else row.description = '游戏插件密钥，使用 32 至 256 位随机可打印 ASCII 字符，不含空格';
        }
        result[s.key] = row;
    });
    res.json({ settings: result });
});

// PUT /api/admin/settings
router.put('/settings', (req, res) => {
    const { key, value } = req.body;
    if (typeof key !== 'string' || !key || key.startsWith('smtp_')) return res.status(400).json({ error: '缺少 key 参数' });
    if (key === WEBSITE_KEY) return res.status(400).json({error:'请在网站内容面板保存此配置'});

    const existing = settingsStmts.getAll().find(s => s.key === key);
    const description = existing ? existing.description : '';
    const isSecret = SECRET_SETTING_KEYS.has(key);

    // 敏感项：未提供新值（留空）表示保持原值，不允许清空
    if (isSecret && !value) {
        return res.json({ message: '设置已保存（留空未修改）' });
    }

    if (isSecret && process.env.GAME_API_KEY) return res.status(409).json({error:'密钥由环境变量管理'});
    if (isSecret && !validGameKey(value)) return res.status(400).json({error:'请使用 32 至 256 位可打印 ASCII 字符，不含空格'});
    settingsStmts.set(key, value || '', description);
    logActivity(req.user.id, 'admin_setting',
        isSecret ? `修改设置 ${key}（敏感项，已更新）` : `修改设置 ${key} = ${value}`, req);
    res.json({ message: '设置已保存' });
});

// ===== SMTP 邮件配置 =====

let testMailInFlight = false; // 防止并发重发测试邮件

// GET /api/admin/smtp-config  读取 SMTP 配置（密码掩码显示）
router.get('/smtp-config', (req, res) => {
    res.json({ smtp: getSmtpConfig(true) });
});

// PUT /api/admin/smtp-config  保存 SMTP 配置
router.put('/smtp-config', (req, res) => {
    const fields = req.body || {};
    // 仅接收合法的 SMTP 字段，避免其被写进通用 settings
    const allowed = ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_pass', 'smtp_from', 'smtp_provider', 'smtp_api_url', 'smtp_api_token'];
    const clean = {};
    allowed.forEach(k => { if (k in fields) clean[k] = fields[k]; });
    if (!Object.keys(clean).length) {
        return res.status(400).json({ error: '没有可保存的配置项' });
    }
    if (clean.smtp_provider && !['api', 'smtp'].includes(clean.smtp_provider)) return res.status(400).json({ error: '邮件发送方式无效' });
    if (clean.smtp_api_url) {
        try { const u = new URL(clean.smtp_api_url); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) throw new Error(); }
        catch { return res.status(400).json({ error: '邮件 API 地址无效' }); }
    }
    saveSmtpConfig(clean);
    logActivity(req.user.id, 'admin_smtp_update', '修改 SMTP 邮件配置', req);
    res.json({ message: 'SMTP 配置已保存', smtp: getSmtpConfig(true) });
});

// POST /api/admin/smtp-test  发送测试邮件
router.post('/smtp-test', async (req, res) => {
    const { to } = req.body || {};
    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        return res.status(400).json({ error: '请填写有效的收件邮箱' });
    }
    if (testMailInFlight) {
        return res.status(429).json({ error: '已有测试邮件发送中，请稍候' });
    }
    testMailInFlight = true;
    try {
        await sendVerification({ to, code: '123456', username: '邮件配置测试' });
        try { logActivity(req.user.id, 'admin_smtp_test', `发送邮件配置测试到 ${to}`, req); }
        catch { console.error('[mail-test] 邮件已提交，但活动记录写入失败'); }
        res.json({ message: '测试邮件已成功发送' });
    } catch (err) {
        console.error('[smtp-test] 发送失败:', err.message);
        if (err.deliveryUnknown) return res.status(202).json({ deliveryStatus: 'unknown', message: err.message });
        res.status(502).json({ error: '发送失败: ' + friendlySmtpError(err) });
    } finally {
        testMailInFlight = false;
    }
});

function generateRandomPassword(length) {
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

// ===== 数据备份 / 恢复 =====

// GET /api/admin/backups  备份列表
async function listBackups() {
    const names = await fs.promises.readdir(backupsDir);
    const backups = await Promise.all(names.filter(f => /^(?:backup|pre-restore)-[\w-]+\.db$/i.test(f))
        .map(async file => {
            const st = await fs.promises.stat(path.join(backupsDir, file));
            return {file, size:st.size, modified:st.mtime};
        }));
    return backups.sort((a,b) => b.modified-a.modified);
}

router.get('/backups', tasks.route(async (req,res) => {
    res.json({backups:await listBackups()});
}));

// POST /api/admin/backups  立即创建备份
router.post('/backups', tasks.route(async (req, res) => {
    const filename = `backup-${backupTimestamp()}.db`;
    const target = path.join(backupsDir, filename);
    const size = await require('../models/db').createBackup(target);
    logActivity(req.user.id, 'admin_backup', `创建了数据备份 ${filename}`, req);
    res.json({ message: '数据备份已创建', file: filename, size });
}));

// GET /api/admin/backups/:file  下载备份（防路径穿越）
router.get('/backups/:file', (req, res) => {
    const file = path.basename(req.params.file);
    if (file !== req.params.file || !/^(?:backup|pre-restore)-[\w-]+\.db$/i.test(file)) {
        return res.status(400).json({ error: '文件名不合法' });
    }
    const abs = path.join(backupsDir, file);
    if (!fs.existsSync(abs)) return res.status(404).json({ error: '备份文件不存在' });
    res.download(abs, file);
});

// POST /api/admin/backups/restore  一键恢复（上传备份文件）
router.post('/backups/restore', (req, res) => {
    backupUpload.single('backup')(req, res, (err) => {
        if (err) return res.status(400).json({ error: err.message });
        if (!req.file) return res.status(400).json({ error: '请选择要恢复的 .db 备份文件' });

        // 恢复前先自动备份当前状态，防止误操作无法回退
        let preFile = '';
        try {
            preFile = `pre-restore-${backupTimestamp()}.db`;
            fs.writeFileSync(path.join(backupsDir, preFile), exportBuffer(), {flag:'wx', mode:0o600});
        } catch (e) { return res.status(500).json({error:'无法创建恢复前备份，已取消恢复'}); }

        try {
            restoreFromBuffer(req.file.buffer);
        } catch (e) {
            return res.status(500).json({ error: '数据库恢复失败: ' + e.message });
        }

        logActivity(stmts.findById(req.user.id) ? req.user.id : null, 'admin_restore', '从备份文件恢复了数据库', req);
        res.json({ message: '数据库已恢复成功', preBackup: preFile || null });
    });
});

// POST /api/admin/backups/restore/:file  一键恢复已有备份（防路径穿越）
router.post('/backups/restore/:file', (req, res) => {
    const file = path.basename(req.params.file);
    if (file !== req.params.file || !/^(?:backup|pre-restore)-[\w-]+\.db$/i.test(file)) {
        return res.status(400).json({ error: '文件名不合法' });
    }
    const abs = path.join(backupsDir, file);
    if (!fs.existsSync(abs)) return res.status(404).json({ error: '备份文件不存在' });

    // 恢复前先自动备份当前状态，防止误操作无法回退
    let preFile = '';
    try {
        preFile = `pre-restore-${backupTimestamp()}.db`;
        fs.writeFileSync(path.join(backupsDir, preFile), exportBuffer(), {flag:'wx', mode:0o600});
    } catch (e) { return res.status(500).json({error:'无法创建恢复前备份，已取消恢复'}); }

    try {
        restoreFromBuffer(fs.readFileSync(abs));
    } catch (e) {
        return res.status(500).json({ error: '数据库恢复失败: ' + e.message });
    }

    logActivity(stmts.findById(req.user.id) ? req.user.id : null, 'admin_restore', `从备份 ${file} 恢复了数据库`, req);
    res.json({ message: `已恢复到备份 ${file}`, preBackup: preFile || null });
});

module.exports = router;
