const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const tasks = require('../models/tasks');
const { getItemName, getMaxDamage } = require('../models/items');
const dbModule = require('../models/db');
const { authRequired } = require('../middleware/auth');
const { gameStmts, inventoryStmts } = dbModule;

// playerdata 存储目录
const PLAYERDATA_DIR = path.join(__dirname, '..', '..', 'data', 'playerdata');

// 物品图标缓存目录
const ITEM_ICON_DIR = path.join(__dirname, '..', '..', 'public', 'images', 'mc-items');
// 本地已有完整贴图，CDN 仅作回退
const ITEM_ICON_CDN_SOURCES = [
    'https://mcitemgallery.com/images/1.21.10/',
    'https://minecraft.wiki/images/',
];

// 按插槽区域分组
function groupInventory(items) {
    const hotbar = [], main = [], armor = [], offhand = [];
    for (const item of items) {
        const s = item.slot;
        if (s >= 0 && s <= 8) hotbar[s] = item;
        else if (s >= 9 && s <= 35) main[s - 9] = item;
        else if (s === 40 || s === -106) offhand[0] = item;
        else if (s >= 100 && s <= 103) armor[s === 100 ? 0 : s === 101 ? 1 : s === 102 ? 2 : 3] = item;
    }
    return { hotbar, main, armor, offhand };
}

// API Key 验证
const { verifyGameKey } = require('../middleware/game-key');

const uuidPattern = /^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i;
const invalid = () => Object.assign(new Error('无效的背包数据'), {status:400});

// WebBind 1.5: repeated ASCII UUID, one-byte UTF-8 name length, name,
// unsigned big-endian length and raw .dat bytes. Keep 1.4 JSON support.
function decode(bytes) {
    const players = [];
    let offset = 0;
    while (offset < bytes.length) {
        if (bytes.length - offset < 42 || players.length >= 32) throw invalid();
        const uuid = bytes.toString('utf8', offset, offset+36);
        offset += 36;
        const n = bytes[offset++];
        if (offset+n+4 > bytes.length) throw invalid();
        const name = bytes.toString('utf8',offset,offset+n);
        offset += n;
        const size = bytes.readUInt32BE(offset);
        offset += 4;
        if (!size || offset+size > bytes.length) throw invalid();
        players.push({uuid,name,bytes:bytes.subarray(offset,offset+size)});
        offset += size;
    }
    return players;
}

async function persist(uuid, bytes) {
    const target = path.join(PLAYERDATA_DIR, uuid+'.dat');
    const temp = target+'.'+require('node:crypto').randomUUID()+'.tmp';
    try {
        await fs.promises.writeFile(temp, bytes, {mode:0o600});
        await fs.promises.rename(temp,target);
    } finally {
        await fs.promises.rm(temp,{force:true});
    }
}

let syncing = false;
router.post('/sync', tasks.route(async (req,res) => {
    if (!verifyGameKey(req)) return res.status(403).json({error:'无效的 API Key'});
    if (syncing) return res.status(503).json({error:'正在同步，请稍后重试'});
    const binary = Buffer.isBuffer(req.body);
    const players = binary ? decode(req.body) : req.body?.players;
    if (!Array.isArray(players) || !players.length || players.length > 2048) throw invalid();
    syncing = true;
    try {
        await fs.promises.mkdir(PLAYERDATA_DIR,{recursive:true});
        let count = 0;
        for (let start=0;start<players.length;start+=32) {
            const rows = [];
            const batch = players.slice(start,start+32);
            for (let i=0;i<batch.length;i+=2) {
                const results = await Promise.allSettled(batch.slice(i,i+2).map(async player => {
                    const {uuid,name} = player || {};
                    if (typeof uuid !== 'string' || !uuidPattern.test(uuid) ||
                        typeof name !== 'string' || !name.length || name.length>64) throw invalid();
                    const bytes = binary ? player.bytes : player.datFile ? Buffer.from(player.datFile,'base64') : null;
                    const data = bytes ? await tasks.parse(bytes) : player;
                    if (!data || !Array.isArray(data.items ?? [])) throw invalid();
                    if (bytes) await persist(uuid, bytes);
                    return {uuid,name,data};
                }));
                for (const result of results) {
                    if (result.status === 'fulfilled') rows.push(result.value);
                    else if (result.reason.status !== 400 && result.reason.code) throw result.reason;
                }
            }
            dbModule.atomic(() => {
                for (const {uuid,name,data} of rows) inventoryStmts.upsert(uuid,name,data);
            });
            count += rows.length;
        }
        // Only acknowledge a binary batch when every record is durable.
        if (binary && count !== players.length) return res.status(422).json({synced:count,error:'部分存档无法解析'});
        res.json({success:true,synced:count});
    } finally {
        syncing = false;
    }
}));

/**
 * GET /api/inventory/list
 */
router.get('/list', authRequired, (req, res) => {
    const bindings = gameStmts.getUserBound(req.user.id);
    res.json({ bindings: bindings || [] });
});

/**
 * GET /api/inventory/:gameUsername
 * 获取指定游戏账号的背包数据（从 DB 缓存读取）
 * 如果 DB 无数据，尝试从保存的 .dat 文件中读取
 */
router.get('/:gameUsername', authRequired, async (req, res) => {
    try {
        const { gameUsername } = req.params;

        const bindings = gameStmts.getUserBound(req.user.id);
        const isOwn = bindings && bindings.some(b => b.game_username.toLowerCase() === gameUsername.toLowerCase());

        if (!isOwn && req.user.role !== 'admin') {
            return res.status(403).json({ error: '无权查看该玩家的背包（需先绑定该游戏账号）' });
        }

        // 确定 UUID
        let uuid = null;
        if (req.user.role === 'admin') {
            // 管理员可查询任意已绑定账号，按其 user_id 无关的全局记录解析 UUID
            const g = gameStmts.findByGameUsername(gameUsername);
            if (g && g.uuid) uuid = g.uuid.includes('-') ? g.uuid : g.uuid.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
        } else if (bindings) {
            const bound = bindings.find(b => b.game_username.toLowerCase() === gameUsername.toLowerCase());
            if (bound && bound.uuid) uuid = bound.uuid.includes('-') ? bound.uuid : bound.uuid.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
        }

        // 1. 优先从 DB 读取
        let row = inventoryStmts.getByPlayerName(gameUsername);
        if (!row && uuid) row = inventoryStmts.getByUuid(uuid);

        // 2. 如果 DB 没有，尝试从本地 .dat 文件读取
        if (!row && uuid && uuidPattern.test(uuid)) {
            const datPath = path.join(PLAYERDATA_DIR, `${uuid}.dat`);
            if (fs.existsSync(datPath)) {
                try {
                    const playerData = await tasks.parse(await fs.promises.readFile(datPath));
                    if (playerData) {
                        // 存入 DB
                        inventoryStmts.upsert(uuid, gameUsername, playerData);
                        const items = playerData.items.map(item => ({
                            ...item,
                            name: item.name || getItemName(item.id),
                            maxDamage: getMaxDamage(item.id),
                        }));
                        const totals = items.reduce((acc, i) => { acc[i.id] = (acc[i.id] || 0) + i.count; return acc; }, {});
                        return res.json({
                            playerName: gameUsername, uuid, ...playerData,
                            xpProgress: Math.round((playerData.xpProgress || 0) * 100),
                            xpLevel: playerData.xpLevel || 0,
                            itemCount: items.reduce((s, i) => s + i.count, 0),
                            uniqueItems: Object.keys(totals).length,
                            updatedAt: new Date().toISOString(),
                            ...groupInventory(items), totals
                        });
                    }
                } catch (e) {
                    console.log(`[inventory] .dat 回退解析失败 (${gameUsername}): ${e.message}`);
                }
            }
        }

        if (!row) {
            return res.status(404).json({ error: '暂无背包数据，请等待玩家上线或退出后插件同步' });
        }

        const items = (row.items ?? []).map(item => ({
            ...item,
            name: item.displayName || item.name || getItemName(item.id),
            maxDamage: getMaxDamage(item.id),
        }));

        const totals = items.reduce((acc, item) => { acc[item.id] = (acc[item.id] || 0) + item.count; return acc; }, {});

        res.json({
            playerName: row.player_name, uuid: row.uuid,
            health: row.health, foodLevel: row.food_level,
            xpLevel: row.xp_level, xpProgress: Math.round((row.xp_progress || 0) * 100),
            xpTotal: row.xp_total, itemCount: row.item_count,
            uniqueItems: Object.keys(totals).length, updatedAt: row.updated_at,
            ...groupInventory(items), totals
        });
    } catch (err) {
        console.error('[inventory] 查询失败:', err.message);
        res.status(500).json({ error: '查询背包数据失败: ' + err.message });
    }
});

/**
 * GET /api/inventory/item-icon/:itemName
 * 物品图标缓存代理：首次从 CDN 下载并缓存到本地，后续直接返回缓存
 */
router.get('/item-icon/:itemName', async (req, res) => {
    try {
        const itemName = req.params.itemName.replace(/[^a-z0-9_\.\-]/gi, '');
        if (!itemName || !itemName.endsWith('.png')) {
            return res.status(400).json({ error: '无效的文件名' });
        }

        const cachePath = path.join(ITEM_ICON_DIR, itemName);

        // 已有缓存，直接返回
        if (fs.existsSync(cachePath)) {
            res.set('Cache-Control', 'public, max-age=86400');
            return res.sendFile(cachePath);
        }

        // 依次尝试多个 CDN 源
        let buffer = null;
        for (const cdnBase of ITEM_ICON_CDN_SOURCES) {
            try {
                const response = await fetch(cdnBase + itemName);
                if (response.ok) {
                    buffer = Buffer.from(await response.arrayBuffer());
                    break;
                }
            } catch { /* 当前源失败，尝试下一个 */ }
        }

        if (!buffer) {
            return res.status(404).json({ error: '图标不存在' });
        }

        // 确保缓存目录存在
        if (!fs.existsSync(ITEM_ICON_DIR)) {
            fs.mkdirSync(ITEM_ICON_DIR, { recursive: true });
        }

        fs.writeFileSync(cachePath, buffer);
        console.log(`[icon] 已缓存: ${itemName}`);

        res.set('Content-Type', 'image/png');
        res.set('Cache-Control', 'public, max-age=86400');
        res.send(buffer);
    } catch (e) {
        console.error(`[icon] 获取失败 (${req.params.itemName}):`, e.message);
        res.status(502).json({ error: 'CDN 获取失败' });
    }
});

module.exports = router;
