const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');
const { sha256 } = require('../middleware/security');

const DB_PATH = path.join(__dirname, '..', '..', 'data', 'ctmc.db');

let db = null;
function openDatabase(file) {
    const connection = new DatabaseSync(file);
    try {
        const mode = file === DB_PATH && process.env.SQLITE_JOURNAL !== 'DELETE' ? 'WAL' : 'DELETE';
        connection.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=${mode}; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF`);
        return connection;
    } catch (error) {
        connection.close();
        throw error;
    }
}

async function getDb() {
    if (db) return db;
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const existing = fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0;
    db = openDatabase(DB_PATH);
    try {
        db.exec('BEGIN IMMEDIATE');
        if (existing && query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='users'").length) migrateDb();
        else createTables();
        if (!query('SELECT 1 FROM users LIMIT 1').length) createAdmin();
        db.exec('COMMIT');
        return db;
    } catch (error) {
        db.close();
        db = null;
        throw error;
    }
}

function createTables() {
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            nickname TEXT DEFAULT '',
            role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'admin')),
            status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'banned')),
            ban_reason TEXT DEFAULT '',
            totp_secret TEXT DEFAULT '',
            totp_enabled INTEGER DEFAULT 0,
            failed_login_attempts INTEGER DEFAULT 0,
            locked_until DATETIME DEFAULT NULL,
            email_verified INTEGER DEFAULT 0,
            avatar_url TEXT DEFAULT '',
            gift_claimed INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT (datetime('now', 'localtime')),
            updated_at DATETIME DEFAULT (datetime('now', 'localtime'))
        )
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS login_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            ip_address TEXT DEFAULT '',
            user_agent TEXT DEFAULT '',
            success INTEGER DEFAULT 1,
            detail TEXT DEFAULT '',
            created_at DATETIME DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS activity_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            action TEXT NOT NULL,
            detail TEXT DEFAULT '',
            ip_address TEXT DEFAULT '',
            created_at DATETIME DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            token_hash TEXT NOT NULL,
            expires_at DATETIME NOT NULL,
            user_agent TEXT DEFAULT '',
            ip_address TEXT DEFAULT '',
            revoked INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS email_verifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            email TEXT NOT NULL,
            code TEXT NOT NULL,
            expires_at DATETIME NOT NULL,
            used INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS game_accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            game_username TEXT NOT NULL,
            uuid TEXT DEFAULT '',
            bound_at DATETIME DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            UNIQUE(user_id, game_username)
        )
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            description TEXT DEFAULT '',
            updated_at DATETIME DEFAULT (datetime('now', 'localtime'))
        )
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS player_inventories (
            uuid TEXT PRIMARY KEY,
            player_name TEXT NOT NULL,
            health REAL DEFAULT 20,
            food_level INTEGER DEFAULT 20,
            xp_level INTEGER DEFAULT 0,
            xp_progress REAL DEFAULT 0,
            xp_total INTEGER DEFAULT 0,
            items_json TEXT DEFAULT '[]',
            item_count INTEGER DEFAULT 0,
            updated_at DATETIME DEFAULT (datetime('now', 'localtime'))
        )
    `);

    createCommunityTables();
    db.exec(`
        CREATE INDEX IF NOT EXISTS session_token_active ON sessions(token_hash,expires_at) WHERE revoked=0;
        CREATE INDEX IF NOT EXISTS session_owner_active ON sessions(user_id,created_at DESC) WHERE revoked=0;
        CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);
        CREATE INDEX IF NOT EXISTS verification_expiry ON email_verifications(expires_at);
        CREATE INDEX IF NOT EXISTS login_owner ON login_logs(user_id,id DESC);
        CREATE INDEX IF NOT EXISTS activity_owner ON activity_logs(user_id,id DESC);
        CREATE INDEX IF NOT EXISTS game_name ON game_accounts(game_username);
        CREATE INDEX IF NOT EXISTS inventory_name ON player_inventories(LOWER(player_name));
        CREATE INDEX IF NOT EXISTS user_created ON users(created_at DESC,id DESC);
        CREATE INDEX IF NOT EXISTS notification_unread ON player_notifications(user_id) WHERE is_read=0;
        CREATE INDEX IF NOT EXISTS request_state ON resource_requests(status,user_id);
        CREATE INDEX IF NOT EXISTS ticket_state ON support_tickets(status,user_id);
    `);

    // 插入默认设置
    const insertSetting = (k, v, d) => {
        const rows = query('SELECT key FROM settings WHERE key = ?', [k]);
        if (!rows.length) run('INSERT INTO settings (key, value, description) VALUES (?, ?, ?)', [k, v, d]);
    };
    insertSetting('game_api_key', '', '游戏服务器API密钥，需与插件config.yml中的api-key一致');
    insertSetting('game_auth_url', 'http://localhost:10737/v1/api/auth/login', '密码验证模式API地址（可选）');
    insertSetting('game_db_path', '', 'CatSeedLogin accounts.db路径（同机器直接验证模式，留空则使用验证码模式）');
    insertSetting('playerdata_path', '', 'Minecraft服务端world/playerdata路径（背包查看功能，留空则自动检测）');
}

function migrateDb() {
    const colNames = query('PRAGMA table_info(users)').map(row => row.name);
    if (!['id','username','password_hash','role','email','created_at','updated_at'].every(key => colNames.includes(key))) throw new Error('Invalid user schema');

    const additions = [
        { name: 'nickname', sql: "ALTER TABLE users ADD COLUMN nickname TEXT DEFAULT ''" },
        { name: 'status', sql: "ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'banned'))" },
        { name: 'ban_reason', sql: "ALTER TABLE users ADD COLUMN ban_reason TEXT DEFAULT ''" },
        { name: 'totp_secret', sql: "ALTER TABLE users ADD COLUMN totp_secret TEXT DEFAULT ''" },
        { name: 'totp_enabled', sql: 'ALTER TABLE users ADD COLUMN totp_enabled INTEGER DEFAULT 0' },
        { name: 'failed_login_attempts', sql: 'ALTER TABLE users ADD COLUMN failed_login_attempts INTEGER DEFAULT 0' },
        { name: 'locked_until', sql: 'ALTER TABLE users ADD COLUMN locked_until DATETIME DEFAULT NULL' },
        { name: 'email_verified', sql: 'ALTER TABLE users ADD COLUMN email_verified INTEGER DEFAULT 0' },
        { name: 'avatar_url', sql: "ALTER TABLE users ADD COLUMN avatar_url TEXT DEFAULT ''" },
        { name: 'gift_claimed', sql: 'ALTER TABLE users ADD COLUMN gift_claimed INTEGER DEFAULT 0' },
    ];

    additions.forEach(a => {
        if (!colNames.includes(a.name)) db.exec(a.sql);
    });

    // 创建新表（如果不存在）
    createTables();
}

function createAdmin() {
    // 前端 sha256(明文) → 后端 bcrypt(sha256)（双重保护）
    // 管理员密码必须通过环境变量 ADMIN_PASSWORD 提供，杜绝硬编码凭据
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword || adminPassword.length < 8 || adminPassword === 'please-change-me') {
        throw new Error('首次启动请配置 ADMIN_PASSWORD，至少 8 位且不能使用示例密码');
    }
    const sha256Password = sha256(adminPassword);
    const adminHash = bcrypt.hashSync(sha256Password, 10);
    run(
        'INSERT INTO users (username, email, password_hash, nickname, role, status, email_verified) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ['admin', 'admin@example.invalid', adminHash, '系统管理员', 'admin', 'active', 1]
    );
    console.log('[db] 已创建默认管理员账号: admin');
}

function exportBuffer() {
    return Buffer.from(db.serialize());
}

// Validate and migrate a private copy before atomically replacing the live file.
// Restore runs synchronously and requires a single application process.
function restoreFromBuffer(buffer) {
    if (backingUp) throw new Error('备份正在进行');
    if (!db || !Buffer.isBuffer(buffer) || buffer.subarray(0,16).toString() !== 'SQLite format 3\0') {
        throw new Error('Invalid SQLite backup');
    }
    const live = db;
    const candidate = DB_PATH + '.' + require('node:crypto').randomUUID() + '.tmp';
    fs.writeFileSync(candidate, buffer, { flag: 'wx', mode: 0o600 });
    try {
        db = openDatabase(candidate);
        if (query('PRAGMA integrity_check')[0]?.integrity_check !== 'ok' ||
            query("SELECT 1 FROM sqlite_schema WHERE type IN ('trigger','view') LIMIT 1").length) {
            throw new Error('Invalid database structure');
        }
        db.exec('BEGIN IMMEDIATE');
        migrateDb();
        db.exec('COMMIT');
        db.close();
        // Require exclusive access and checkpoint WAL before swapping the main file.
        if (live.prepare('PRAGMA journal_mode=DELETE').get().journal_mode !== 'delete') {
            throw new Error('数据库正在使用，无法切换日志模式');
        }
        live.close();
        try { fs.renameSync(candidate, DB_PATH); }
        finally { db = openDatabase(DB_PATH); }
        return true;
    } finally {
        if (live.isOpen) {
            if (db !== live && db.isOpen) db.close();
            db = live;
        }
        fs.rmSync(candidate, {force:true});
    }
}

// Keep prepared statements tied to their owning connection across restores.
const caches = new WeakMap();
function statement(sql) {
    let cache = caches.get(db);
    if (!cache) caches.set(db, cache = new Map());
    if (!cache.has(sql)) {
        if (cache.size >= 160) cache.delete(cache.keys().next().value);
        cache.set(sql, db.prepare(sql));
    }
    return cache.get(sql);
}
function query(sql, params = []) {
    return statement(sql).all(...params).map(row => ({ ...row }));
}

let lastInsertId = 0;
function run(sql, params = []) {
    lastInsertId = statement(sql).run(...params).lastInsertRowid;
}

function getLastInsertId() {
    return lastInsertId;
}

// ===== 用户操作 =====
const stmts = {
    findByUsername: (username) => {
        const rows = query('SELECT * FROM users WHERE username = ?', [username]);
        return rows[0] || null;
    },
    findByEmail: (email) => {
        const rows = query('SELECT * FROM users WHERE email = ?', [email]);
        return rows[0] || null;
    },
    findById: (id) => {
        const rows = query(
            'SELECT id, username, email, nickname, role, status, ban_reason, totp_enabled, email_verified, avatar_url, gift_claimed, created_at, updated_at FROM users WHERE id = ?',
            [id]
        );
        return rows[0] || null;
    },
    findByIdFull: (id) => {
        const rows = query('SELECT * FROM users WHERE id = ?', [id]);
        return rows[0] || null;
    },
    adminStats: () => query(`SELECT COUNT(*) AS total, total(role='admin') AS admins,
        total(status='banned') AS banned, total(totp_enabled) AS twoFa FROM users`)[0],
    page: ({q, role, status, page}) => {
        const conditions = [], values = [];
        for (const [field,value] of [['role',role],['status',status]]) {
            if (value && typeof value === 'string') {
                conditions.push(field+'=?');
                values.push(value);
            }
        }
        if (typeof q === 'string' && q.trim()) {
            const term = q.trim().slice(0,128).toLowerCase();
            conditions.push('(instr(lower(username),?) OR instr(lower(email),?) OR instr(lower(nickname),?))');
            values.push(term,term,term);
        }
        const where = conditions.length ? ' WHERE '+conditions.join(' AND ') : '';
        const total = query('SELECT COUNT(*) AS n FROM users'+where, values)[0].n;
        const pages = Math.max(1, Math.ceil(total/20));
        page = Math.min(pages, Math.max(1, parseInt(page,10)||1));
        const users = query(`SELECT id,username,email,nickname,role,status,ban_reason,totp_enabled,
            email_verified,avatar_url,gift_claimed,created_at,updated_at,
            (SELECT COUNT(*) FROM game_accounts WHERE user_id=users.id) AS mc_bound_count
            FROM users`+where+' ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET ?', [...values, (page-1)*20]);
        return {users,total,page,pages};
    },
    findAll: () => {
        return query(
            'SELECT id, username, email, nickname, role, status, ban_reason, totp_enabled, email_verified, avatar_url, gift_claimed, created_at, updated_at FROM users ORDER BY created_at DESC'
        );
    },
    insert: (username, email, passwordHash, nickname, role) => {
        run(
            'INSERT INTO users (username, email, password_hash, nickname, role, status, email_verified) VALUES (?, ?, ?, ?, ?, ?, 0)',
            [username, email, passwordHash, nickname || '', role || 'user', 'active']
        );
        return getLastInsertId();
    },
    updateNickname: (nickname, id) => {
        run("UPDATE users SET nickname = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", [nickname, id]);
    },
    updatePassword: (passwordHash, id) => {
        run("UPDATE users SET password_hash = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", [passwordHash, id]);
    },
    updateRole: (role, id) => {
        run("UPDATE users SET role = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", [role, id]);
    },
    banUser: (id, reason) => {
        run("UPDATE users SET status = 'banned', ban_reason = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", [reason || '', id]);
    },
    unbanUser: (id) => {
        run("UPDATE users SET status = 'active', ban_reason = '', updated_at = datetime('now', 'localtime') WHERE id = ?", [id]);
    },
    updateTotp: (secret, enabled, id) => {
        run("UPDATE users SET totp_secret = ?, totp_enabled = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", [secret, enabled, id]);
    },
    incrementFailedAttempts: (id) => {
        run("UPDATE users SET failed_login_attempts = failed_login_attempts + 1, updated_at = datetime('now', 'localtime') WHERE id = ?", [id]);
    },
    lockAccount: (id) => {
        run("UPDATE users SET locked_until = datetime('now', 'localtime', '+15 minutes'), failed_login_attempts = 0, updated_at = datetime('now', 'localtime') WHERE id = ?", [id]);
    },
    unlockAccount: (id) => {
        run("UPDATE users SET locked_until = NULL, failed_login_attempts = 0, updated_at = datetime('now', 'localtime') WHERE id = ?", [id]);
    },
    setEmailVerified: (id) => {
        run("UPDATE users SET email_verified = 1, updated_at = datetime('now', 'localtime') WHERE id = ?", [id]);
    },
    setEmailUnverified: (id) => {
        run("UPDATE users SET email_verified = 0, updated_at = datetime('now', 'localtime') WHERE id = ?", [id]);
    },
    updateEmail: (email, id) => {
        run("UPDATE users SET email = ?, email_verified = 0, updated_at = datetime('now', 'localtime') WHERE id = ?", [email, id]);
    },
    deleteById: (id) => {
        communityStmts.atomic(() => {
            run('UPDATE resource_requests SET reviewer_id = NULL WHERE reviewer_id = ?', [id]);
            run('DELETE FROM ticket_messages WHERE ticket_id IN (SELECT id FROM support_tickets WHERE user_id = ?)', [id]);
            for (const table of ['support_tickets', 'resource_requests', 'resource_favorites', 'player_notifications']) {
                run(`DELETE FROM ${table} WHERE user_id = ?`, [id]);
            }
            for (const table of ['login_logs_archive','activity_logs_archive']) {
                if (query("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?",[table]).length) {
                    run(`DELETE FROM ${table} WHERE user_id=?`, [id]);
                }
            }
            run('DELETE FROM users WHERE id = ?', [id]);
        });
    },
    updateAvatar: (avatarUrl, id) => {
        run("UPDATE users SET avatar_url = ?, updated_at = datetime('now', 'localtime') WHERE id = ?", [avatarUrl, id]);
    },
    claimGift: (id) => {
        run("UPDATE users SET gift_claimed = 1, updated_at = datetime('now', 'localtime') WHERE id = ?", [id]);
    },
    countUsers: () => {
        const rows = query('SELECT COUNT(*) AS count FROM users');
        return rows[0] || { count: 0 };
    },
};

// ===== 登录日志 =====
const logStmts = {
    addLoginLog: (userId, ip, userAgent, success, detail) => {
        run('INSERT INTO login_logs (user_id, ip_address, user_agent, success, detail) VALUES (?, ?, ?, ?, ?)',
            [userId, ip, userAgent, success ? 1 : 0, detail || '']);
    },
    getLoginHistory: (userId, limit = 50) => {
        return query('SELECT * FROM login_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?', [userId, limit]);
    },
};

// ===== 活动日志 =====
const activityStmts = {
    addActivity: (userId, action, detail, ip) => {
        run('INSERT INTO activity_logs (user_id, action, detail, ip_address) VALUES (?, ?, ?, ?)',
            [userId, action, detail, ip || '']);
    },
    getActivityLog: (userId, limit = 50) => {
        return query('SELECT * FROM activity_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?', [userId, limit]);
    },
};

// ===== 会话管理 =====
const sessionStmts = {
    createSession: (userId, tokenHash, expiresAt, userAgent, ip) => {
        run('INSERT INTO sessions (user_id, token_hash, expires_at, user_agent, ip_address) VALUES (?, ?, ?, ?, ?)',
            [userId, tokenHash, expiresAt, userAgent, ip]);
        return getLastInsertId();
    },
    revokeSession: (id) => {
        run('UPDATE sessions SET revoked = 1 WHERE id = ?', [id]);
    },
    revokeAllUserSessions: (userId) => {
        run('UPDATE sessions SET revoked = 1 WHERE user_id = ? AND revoked = 0', [userId]);
    },
    getActiveSessions: (userId, tokenHash = "") => {
        return query(
            "SELECT id, user_agent, ip_address, created_at, expires_at, token_hash = ? AS current FROM sessions WHERE user_id = ? AND revoked = 0 AND expires_at > datetime('now', 'localtime') ORDER BY created_at DESC",
            [tokenHash, userId]
        );
    },
    isCurrentSession: (id, tokenHash) => {
        return query('SELECT id FROM sessions WHERE id = ? AND token_hash = ? AND revoked = 0', [id, tokenHash]).length > 0;
    },
    isTokenRevoked: (tokenHash) => {
        const rows = query(
            "SELECT id FROM sessions WHERE token_hash = ? AND revoked = 0 AND expires_at > datetime('now', 'localtime')",
            [tokenHash]
        );
        return rows.length === 0;
    },
    getSessionCount: (userId) => {
        const rows = query(
            "SELECT COUNT(*) AS count FROM sessions WHERE user_id = ? AND revoked = 0 AND expires_at > datetime('now', 'localtime')",
            [userId]
        );
        return rows[0]?.count || 0;
    },
};

// ===== 邮箱验证 =====
const verifyStmts = {
    createVerification: (userId, email, code) => {
        run("INSERT INTO email_verifications (user_id, email, code, expires_at) VALUES (?, ?, ?, datetime('now', 'localtime', '+10 minutes'))",
            [userId, email, code]);
        return getLastInsertId();
    },
    verifyCode: (userId, code) => {
        const rows = query(
            "SELECT * FROM email_verifications WHERE user_id = ? AND code = ? AND used = 0 AND expires_at > datetime('now', 'localtime') ORDER BY created_at DESC LIMIT 1",
            [userId, code]
        );
        if (rows.length) {
            run('UPDATE email_verifications SET used = 1 WHERE id = ?', [rows[0].id]);
            return true;
        }
        return false;
    },
};

module.exports = { getDb, exportBuffer, restoreFromBuffer, stmts, logStmts, activityStmts, sessionStmts, verifyStmts };

// ===== 游戏账号绑定 =====
const gameStmts = {
    findByUserAndGame: (userId, gameUsername) => {
        const rows = query('SELECT * FROM game_accounts WHERE user_id = ? AND game_username = ?', [userId, gameUsername]);
        return rows[0] || null;
    },
    findByGameUsername: (gameUsername) => {
        const rows = query('SELECT * FROM game_accounts WHERE game_username = ?', [gameUsername]);
        return rows[0] || null;
    },
    getUserBound: (userId) => {
        return query('SELECT * FROM game_accounts WHERE user_id = ? ORDER BY bound_at DESC', [userId]);
    },
    bind: (userId, gameUsername, uuid) => {
        run('INSERT INTO game_accounts (user_id, game_username, uuid) VALUES (?, ?, ?)', [userId, gameUsername, uuid || '']);
        return getLastInsertId();
    },
    unbind: (userId, gameUsername) => {
        run('DELETE FROM game_accounts WHERE user_id = ? AND game_username = ?', [userId, gameUsername]);
    },
    updateUuid: (userId, gameUsername, uuid) => {
        run('UPDATE game_accounts SET uuid = ? WHERE user_id = ? AND game_username = ?', [uuid, userId, gameUsername]);
    },
    findByUuid: (uuid) => {
        const rows = query('SELECT * FROM game_accounts WHERE uuid = ?', [uuid]);
        return rows[0] || null;
    },
    // 返回每个用户绑定的游戏账号数量 [{ user_id, cnt }]
    getBindingCounts: () => {
        return query('SELECT user_id, COUNT(*) AS cnt FROM game_accounts GROUP BY user_id');
    },
};

module.exports.gameStmts = gameStmts;

// ===== 系统设置 =====
const settingsStmts = {
    getAll: () => query('SELECT * FROM settings ORDER BY key'),
    get: (key) => {
        const rows = query('SELECT * FROM settings WHERE key = ?', [key]);
        return rows.length ? rows[0].value : null;
    },
    set: (key, value, description) => {
        const rows = query('SELECT key FROM settings WHERE key = ?', [key]);
        if (rows.length) {
            run('UPDATE settings SET value = ?, description = ?, updated_at = datetime(\'now\', \'localtime\') WHERE key = ?', [value, description || '', key]);
        } else {
            run('INSERT INTO settings (key, value, description) VALUES (?, ?, ?)', [key, value, description || '']);
        }
    },
    delete: (key) => run('DELETE FROM settings WHERE key = ?', [key]),
};

module.exports.settingsStmts = settingsStmts;

// ===== 玩家背包 =====
const inventoryStmts = {
    upsert: (uuid, playerName, data) => {
        const itemsJson = JSON.stringify(data.items ?? []);
        const itemCount = (data.items ?? []).reduce((s, i) => s + (i.count ?? 0), 0);
        run(`
            INSERT INTO player_inventories (uuid, player_name, health, food_level, xp_level, xp_progress, xp_total, items_json, item_count, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
            ON CONFLICT(uuid) DO UPDATE SET
                player_name = excluded.player_name,
                health = excluded.health,
                food_level = excluded.food_level,
                xp_level = excluded.xp_level,
                xp_progress = excluded.xp_progress,
                xp_total = excluded.xp_total,
                items_json = excluded.items_json,
                item_count = excluded.item_count,
                updated_at = excluded.updated_at
        `, [uuid, playerName, data.health ?? 20, data.foodLevel ?? 20, data.xpLevel ?? 0, data.xpProgress ?? 0, data.xpTotal ?? 0, itemsJson, itemCount]);
    },
    getByUuid: (uuid) => {
        const rows = query('SELECT * FROM player_inventories WHERE uuid = ?', [uuid]);
        if (!rows.length) return null;
        const r = rows[0];
        r.items = JSON.parse(r.items_json || '[]');
        return r;
    },
    getByPlayerName: (playerName) => {
        const rows = query("SELECT * FROM player_inventories WHERE LOWER(player_name) = LOWER(?)", [playerName]);
        if (!rows.length) return null;
        const r = rows[0];
        r.items = JSON.parse(r.items_json || '[]');
        return r;
    },
    deleteOlderThan: (seconds) => {
        run("DELETE FROM player_inventories WHERE updated_at < datetime('now', 'localtime', ?)", [`-${seconds} seconds`]);
    },
};

module.exports.inventoryStmts = inventoryStmts;

function createCommunityTables() {
    db.exec(`
        CREATE TABLE IF NOT EXISTS resource_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
            source TEXT NOT NULL, project_id TEXT NOT NULL, title TEXT NOT NULL, project_url TEXT NOT NULL,
            game_version TEXT NOT NULL DEFAULT '', loader TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','installed','cancelled')),
            admin_note TEXT NOT NULL DEFAULT '', reviewer_id INTEGER REFERENCES users(id),
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
        CREATE INDEX IF NOT EXISTS request_user_idx ON resource_requests(user_id, id DESC);
        CREATE TABLE IF NOT EXISTS support_tickets (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
            subject TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN ('game','account','bug','suggestion','other')),
            status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','resolved','closed')),
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
        CREATE INDEX IF NOT EXISTS ticket_user_idx ON support_tickets(user_id, id DESC);
        CREATE TABLE IF NOT EXISTS ticket_messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT, ticket_id INTEGER NOT NULL REFERENCES support_tickets(id),
            user_id INTEGER NOT NULL REFERENCES users(id), is_staff INTEGER NOT NULL DEFAULT 0,
            body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
        CREATE INDEX IF NOT EXISTS ticket_message_idx ON ticket_messages(ticket_id, id);
        CREATE TABLE IF NOT EXISTS resource_favorites (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
            source TEXT NOT NULL, project_id TEXT NOT NULL, title TEXT NOT NULL, project_url TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), UNIQUE(user_id, source, project_id)
        );
        CREATE TABLE IF NOT EXISTS player_notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id),
            message TEXT NOT NULL, target TEXT NOT NULL CHECK(target IN ('requests','tickets')),
            target_id INTEGER NOT NULL, is_read INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
        );
        CREATE INDEX IF NOT EXISTS notification_user_idx ON player_notifications(user_id, id DESC);
    `);
}

// Use one transaction for a ticket, its messages, notifications and audit log.
const communityStmts = {
    query,
    execute: (sql, params = []) => run(sql, params),
    insert: (sql, params = []) => {
        run(sql, params);
        return query('SELECT last_insert_rowid() AS id')[0].id;
    },
    atomic: work => {
        db.exec('BEGIN IMMEDIATE');
        try { const result = work(); db.exec('COMMIT'); return result; }
        catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    logPage: (table, userId, page) => {
        if (!['login_logs','activity_logs'].includes(table)) throw new Error('Invalid log table');
        const total = query(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, [userId])[0].count;
        const pages = Math.max(1, Math.ceil(total / 20));
        page = Math.min(page, pages);
        return {logs: query(`SELECT * FROM ${table} WHERE user_id = ? ORDER BY id DESC LIMIT 20 OFFSET ?`, [userId, (page - 1) * 20]), total, page, pages, pageSize:20};
    }
};
module.exports.communityStmts = communityStmts;

function summary(userId, staff=false) {
    const row = (sql, params) => query(sql, params)[0];
    const pending=row("SELECT COUNT(*) AS count FROM resource_requests WHERE user_id=? AND status IN ('pending','approved')",[userId]).count;
    const tickets=row("SELECT COUNT(*) AS count FROM support_tickets WHERE user_id=? AND status IN ('open','in_progress')",[userId]).count;
    const unread=row('SELECT COUNT(*) AS count FROM player_notifications WHERE user_id=? AND is_read=0',[userId]).count;
    const favorites=row('SELECT COUNT(*) AS count FROM resource_favorites WHERE user_id=?',[userId]).count;
    const result={pending,tickets,unread,favorites};
    if(staff)result.queue={requests:row("SELECT COUNT(*) AS count FROM resource_requests WHERE status='pending'").count,tickets:row("SELECT COUNT(*) AS count FROM support_tickets WHERE status IN ('open','in_progress')").count};
    return result;
}

function overview(userId) {
    return {
        summary: summary(userId),
        bindings: gameStmts.getUserBound(userId),
        sessions: query("SELECT COUNT(*) AS n FROM sessions WHERE user_id=? AND revoked=0 AND expires_at>datetime('now','localtime')",[userId])[0].n,
        logins: query('SELECT COUNT(*) AS n FROM login_logs WHERE user_id=?',[userId])[0].n
    };
}

// No activity is archived without an explicit retention setting. Keep history
// in the same snapshot, and only move a bounded number of records per tick.
function archiveLogs(days) {
    if (!Number.isInteger(days) || days < 1 || days > 36500) return;
    for (const table of ['login_logs','activity_logs']) {
        db.exec(`CREATE TABLE IF NOT EXISTS ${table}_archive AS SELECT * FROM ${table} WHERE 0;
            CREATE INDEX IF NOT EXISTS ${table}_age ON ${table}(created_at)`);
        const ids = query(`SELECT id FROM ${table} WHERE created_at < datetime('now','localtime',?) ORDER BY created_at LIMIT 500`, ['-'+days+' days']);
        if (!ids.length) continue;
        const values=ids.map(row=>row.id);
        const where=' WHERE id IN ('+values.map(()=>'?').join(',')+')';
        run(`INSERT INTO ${table}_archive SELECT * FROM ${table}` + where,values);
        run(`DELETE FROM ${table}` + where,values);
    }
}

function pruneExpired() {
    communityStmts.atomic(() => {
        archiveLogs(Number(process.env.LOG_ARCHIVE_DAYS));
        run("DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 day') LIMIT 500)");
        run("DELETE FROM email_verifications WHERE id IN (SELECT id FROM email_verifications WHERE expires_at < datetime('now','localtime','-1 day') LIMIT 500)");
    });
}
Object.assign(module.exports,{summary,overview,pruneExpired,atomic: communityStmts.atomic});

let backingUp = false;
module.exports.createBackup = async function createBackup(target) {
    if (backingUp) throw new Error('已有备份任务正在执行');
    backingUp = true;
    const temp = target + '.partial';
    try {
        await fs.promises.writeFile(temp, '', { flag: 'wx', mode: 0o600 });
        await require('node:sqlite').backup(db, temp, { rate: 64 });
        const { size } = await fs.promises.stat(temp);
        await fs.promises.rename(temp, target);
        return size;
    } finally {
        backingUp = false;
        await fs.promises.rm(temp, {force:true});
    }
};
