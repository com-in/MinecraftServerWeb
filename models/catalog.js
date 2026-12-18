const CACHE_TTL = 5 * 60 * 1000;
const cache = new Map();
const fail = (status, message) => Object.assign(new Error(message), {status, publicMessage:message});
const slugPattern = /^[a-zA-Z0-9_.-]{1,100}$/;
function projectId(source, id) {
    if (typeof id !== 'string' || !['modrinth','hangar'].includes(source)) throw fail(400,'资源来源或项目编号无效');
    const pieces = id.split('/');
    if ((source === 'modrinth' && pieces.length !== 1) || (source === 'hangar' && pieces.length !== 2) || pieces.some(piece => !slugPattern.test(piece) || piece === '.' || piece === '..')) throw fail(400,'项目编号格式无效');
    return pieces.map(encodeURIComponent).join('/');
}
const pending = new Map();
function getJson(url) {
    if (!pending.has(url)) pending.set(url, loadJson(url).finally(() => pending.delete(url)));
    return pending.get(url);
}
async function loadJson(url) {
    const cached = cache.get(url);
    if (cached && cached.expires > Date.now()) return cached.data;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
        const response = await fetch(url, {signal:controller.signal,redirect:'error',headers:{'User-Agent':'GoldenCarrotMC/1.0 (https://mc.ctfun.top; community resource requests)','Accept':'application/json'}});
        if (!response.ok) throw fail(response.status === 404 ? 404 : 502, response.status === 404 ? '项目不存在或已下架' : '资源平台暂时无法访问，请稍后重试');
        const data = await response.json();
        if (cache.size >= 150) cache.delete(cache.keys().next().value);
        cache.set(url,{data,expires:Date.now()+CACHE_TTL});
        return data;
    } catch (error) { if (error.status) throw error; throw fail(502,'资源平台连接失败或超时，请稍后重试'); }
    finally {clearTimeout(timeout);}
}
function normalizeModrinth(p) {
    const id = String(p.project_id || p.id || '');
    const kind = p.project_type || 'mod';
    return {source:'modrinth',id,title:String(p.title || p.slug || id),description:String(p.description || '').slice(0,800),author:String(p.author || ''),url:`https://modrinth.com/${kind}/${encodeURIComponent(p.slug || id)}`,icon:typeof p.icon_url === 'string' && p.icon_url.startsWith('https://cdn.modrinth.com/')?p.icon_url:null,downloads:Number(p.downloads)||0,versions:p.game_versions || p.versions || [],loaders:p.loaders || (p.categories || []).filter(x=>['forge','neoforge','fabric','quilt','paper','purpur','spigot','bukkit','folia'].includes(x)),kind};
}
function normalizeHangar(p) {
    const owner=p.namespace?.owner, slug=p.namespace?.slug;
    if (!owner || !slug || !p.supportedPlatforms?.PAPER) throw fail(400,'该项目未声明支持 Paper');
    return {source:'hangar',id:owner+'/'+slug,title:String(p.name||slug),description:String(p.description||'').slice(0,800),author:owner,url:`https://hangar.papermc.io/${encodeURIComponent(owner)}/${encodeURIComponent(slug)}`,icon:typeof p.avatarUrl==='string'&&p.avatarUrl.startsWith('https://hangarcdn.papermc.io/')?p.avatarUrl:null,downloads:Number(p.stats?.downloads)||0,versions:p.supportedPlatforms.PAPER,loaders:['paper'],kind:'plugin'};
}
async function search({source='modrinth',query='',version='',loader='',kind='mod',page=1}) {
    const limit=12,offset=(page-1)*limit;
    if(source==='hangar'){
        const url=new URL('https://hangar.papermc.io/api/v1/projects');
        url.search=new URLSearchParams({q:query,limit:String(limit),offset:String(offset),platform:'PAPER',sort:'-downloads'});

        const data=await getJson(url.href);
        return {items:(data.result||[]).filter(p=>p.supportedPlatforms?.PAPER).map(normalizeHangar),total:data.pagination?.count||0,page,pageSize:limit};
    }
    const facets=[[`project_type:${kind}`]];
    if(version)facets.push([`versions:${version}`]);
    if(loader)facets.push([`categories:${loader}`]);
    const url=new URL('https://api.modrinth.com/v2/search');
    url.search=new URLSearchParams({query,limit:String(limit),offset:String(offset),facets:JSON.stringify(facets),index:query?'relevance':'downloads'});
    const data=await getJson(url.href);
    return {items:(data.hits||[]).map(normalizeModrinth),total:data.total_hits||0,page,pageSize:limit};
}
async function project(source,id) {
    const encoded=projectId(source,id);
    const p=source==='hangar'?normalizeHangar(await getJson('https://hangar.papermc.io/api/v1/projects/'+encoded)):normalizeModrinth(await getJson('https://api.modrinth.com/v2/project/'+encoded));
    if(source==='modrinth'&&!['mod','plugin'].includes(p.kind))throw fail(400,'仅支持 Mod 或插件项目');
    return p;
}
module.exports={search,project,projectId};
