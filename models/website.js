const { settingsStmts } = require('./db');
const KEY = 'website_content';
const defaults = {
    pingAddress: 'mc.ctfun.top',
    downloadTitle: '下载',
    downloadSubtitle: '获取配套整合包，加入 GCMC 纯公益机械动力服务器',
    cards: [{ title: '纯公益机械动力服务器整合包', badge: '加入必备', description: '请加入 QQ 群获取服务器当前使用的整合包及安装说明。游戏版本、模组加载器和 Mod 列表须与服务器一致；通用优化整合包不能直接作为本服客户端使用。', buttonText: '加入 QQ 群获取整合包', url: 'https://qm.qq.com/q/tyWi6ROzTy' }],
};
function validate(value) {
    const fail = message => { throw Object.assign(new Error(message), {status:400}); };
    const field = (v, max, label, required = true) => {
        if (typeof v !== 'string' || v.length > max || (required && !v.trim())) fail(label + '为空或过长');
        return v.trim();
    };
    if (!value || typeof value !== 'object') fail('网站配置格式无效');
    const pingAddress = field(value.pingAddress, 253, 'Ping 地址');
    const match = pingAddress.match(/^([a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?)(?::([0-9]{1,5}))?$/);
    if (!match || match[1].split('.').some(part=>!part || part.length>63 || part.startsWith('-') || part.endsWith('-')) || (match[2] && (+match[2]<1 || +match[2]>65535))) fail('Ping 地址请填写域名或 IPv4，可附加端口（1–65535），不要填写协议或路径');
    if (!Array.isArray(value.cards) || value.cards.length > 20) fail('卡片最多 20 张');
    return { pingAddress, downloadTitle:field(value.downloadTitle,80,'页面标题'), downloadSubtitle:field(value.downloadSubtitle,300,'页面说明',false), cards:value.cards.map(card=>{
        if (!card || typeof card !== 'object') fail('卡片格式无效');
        const url = field(card.url,2000,'按钮链接');
        try { const parsed = new URL(url); if (!['https:','http:'].includes(parsed.protocol) || parsed.username || parsed.password) fail('链接仅支持 HTTP/HTTPS'); } catch { fail('按钮链接无效，仅支持 HTTP/HTTPS'); }
        return { title:field(card.title,100,'卡片标题'),badge:field(card.badge,30,'标签',false),description:field(card.description,3000,'卡片说明',false),buttonText:field(card.buttonText,50,'按钮文字'),url };
    }) };
}
let cachedRaw, cachedContent;
function getWebsiteContent() {
    try {
        const raw = settingsStmts.get(KEY);
        if (!cachedContent || raw !== cachedRaw) {
            cachedContent = raw ? validate(JSON.parse(raw)) : defaults;
            cachedRaw = raw;
        }
        return cachedContent;
    } catch { return defaults; }
}
function saveWebsiteContent(value) {
    const content=validate(value);
    settingsStmts.set(KEY, JSON.stringify(content), '网站内容（后台网站内容面板管理）');
    return content;
}
module.exports={KEY,defaults,validate,getWebsiteContent,saveWebsiteContent};
