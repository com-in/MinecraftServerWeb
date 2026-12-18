// Shared server snapshot; the browser never supplies an upstream target.
export async function fetchServerStatus() {
    const response = await fetch('/api/status', {signal:AbortSignal.timeout(3500)});
    if (!response.ok) throw new Error('状态服务暂时不可用');
    return response.json();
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
