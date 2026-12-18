// 共享 API 模块：被 status.js 和 home.js 复用
// API fallback 链：先 mcstatus.io（国内访问慢/被墙时）自动回退 mcsrvstat.us

const REQUEST_TIMEOUT = 2000; // 单源探测上限：多源并行，整体控制在 2s 内
const MCSTATUS_GRACE = 250;   // mcstatus.io 优先宽限：其它源先成功时再给它片刻抢占

// 多 API 探测源：谁先返回有效数据用谁
export const API_SOURCES = [
    {
        name: 'mcstatus.io',
        url: (h, p) => `https://api.mcstatus.io/v2/status/java/${h}:${p}`
    },
    {
        name: 'mcsrvstat.us',
        url: (h, p) => `https://api.mcsrvstat.us/3/${h}:${p}`
    }
];

export function splitAddress(addr) {
    const [host, port] = addr.split(':');
    return { host, port: port || '25565' };
}

async function tryFetch(source, host, port) {
    const url = source.url(host, port);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    const start = Date.now();
    try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return { data: await res.json(), latency: Date.now() - start };
    } finally {
        clearTimeout(timer);
    }
}

// 取“成功”中的最早返回者；若全部失败则返回 null（每个源都被 REQUEST_TIMEOUT 中止包裹）
function takeFirstSuccess(list) {
    let pending = list.length;
    return new Promise(resolve => {
        list.forEach(p => p.then(
            v => { if (v && v.r) resolve(v); else if (--pending === 0) resolve(null); },
            () => { if (--pending === 0) resolve(null); }
        ));
    });
}

// mcstatus.io 与 mcsrvstat.us 并行探测，优先 mcstatus.io；
// 任一源成功即尽快返回（快≈好），整体耗时不超过 REQUEST_TIMEOUT
export async function fetchServerStatus(host, port) {
    const sources = API_SOURCES;
    const attempts = sources.map(src => tryFetch(src, host, port).then(
        r => ({ src: src.name, r }),    // 成功
        err => ({ src: src.name, err }) // 失败
    ));
    const deadline = Date.now() + REQUEST_TIMEOUT;
    const withTimeout = (p, ms) => Promise.race([p, new Promise(res => setTimeout(() => res(null), ms))]);

    // ① 等最快成功的源
    const first = await withTimeout(takeFirstSuccess(attempts), Math.max(0, deadline - Date.now()));
    if (!first) throw new Error('所有 API 都失败');

    // ② 先成功者是 mcstatus.io → 直接采用
    if (first.src === 'mcstatus.io') return { ...first.r, source: 'mcstatus.io' };

    // ③ 其它源先成功：给 mcstatus.io 一个宽限期，若它也在窗口内成功则优先它
    const mcIdx = sources.findIndex(s => s.name === 'mcstatus.io');
    if (mcIdx >= 0) {
        const grace = Math.min(MCSTATUS_GRACE, Math.max(0, deadline - Date.now()));
        const mc = await withTimeout(attempts[mcIdx], grace);
        if (mc && mc.r) return { ...mc.r, source: 'mcstatus.io' };
    }

    // ④ 宽限内 mcstatus 无果 → 采用最早成功的源
    return { ...first.r, source: first.src };
}

// 统一解析：自动识别 mcstatus.io / mcsrvstat.us 两种响应格式
export function normalize(raw, source, apiLatency = 0) {
    if (!raw || !raw.online) {
        return { online: false };
    }

    // mcstatus.io: raw.version 是 { name_clean, name_raw }
    // mcsrvstat.us: raw.version 是 string
    const versionObj = typeof raw.version === 'object' && raw.version !== null ? raw.version : null;
    const version = versionObj
        ? (versionObj.name_clean || versionObj.name_raw || '未知')
        : (raw.version || '未知');

    // mcstatus.io: motd.clean 是 string（按 \n 拆）
    // mcsrvstat.us: motd.clean 是 array
    let motd = [];
    if (typeof raw.motd?.clean === 'string') {
        motd = raw.motd.clean.split('\n').filter(Boolean);
    } else if (Array.isArray(raw.motd?.clean)) {
        motd = raw.motd.clean;
    } else if (Array.isArray(raw.motd?.raw)) {
        motd = raw.motd.raw;
    }

    // mcstatus.io 若返回 duration（API 实测查询 MC 服务器的耗时，ms）优先作为真实延迟
    let ping = (typeof raw.duration === 'number' && raw.duration > 0) ? raw.duration : apiLatency;
    if (source === 'mcsrvstat.us') {
        const rp = raw.debug?.ping;
        if (typeof rp === 'number') ping = rp;
        else if (rp === true) ping = -2;       // SRV 解析：在线但延迟未知
        else if (rp === false) ping = -1;      // 超时
    }

    return {
        online: true,
        players: raw.players?.online ?? 0,
        maxPlayers: raw.players?.max ?? 0,
        version,
        software: raw.software || null,
        ping,
        motd,
        playerList: raw.players?.list || []  // mcstatus.io: [{uuid, name_clean}]; mcsrvstat.us: ["name"]
    };
}

// 把 ping 数值映射到 0-5 信号等级（-1=离线，-2=SRV 解析）
export function getSignalLevel(ping) {
    if (ping === -1) return 0;
    if (ping === -2) return 5;
    if (ping < 50) return 5;       // 极佳
    if (ping < 150) return 4;      // 良好
    if (ping < 300) return 3;      // 一般
    if (ping < 600) return 2;      // 较差
    if (ping < 1000) return 1;     // 极差
    return 0;
}
