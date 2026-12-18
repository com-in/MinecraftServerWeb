const assert=require('node:assert/strict');
const catalog=require('../src/models/catalog');
const originalFetch=global.fetch;
let lastUrl;
global.fetch=async(url,options)=>{
    lastUrl=new URL(url);assert.equal(options.redirect,'error');assert.ok(options.signal);
    if(lastUrl.pathname.endsWith('/failure'))throw Error('offline');
    if(lastUrl.pathname.endsWith('/missing'))return {ok:false,status:404};
    if(lastUrl.pathname.endsWith('/pack'))return {ok:true,json:async()=>({id:'pack',slug:'pack',title:'Pack',project_type:'modpack'})};
    if(lastUrl.hostname==='api.modrinth.com'){
        const item={project_id:'create',id:'create',slug:'create',title:'Create',project_type:'mod',description:'Automation',categories:['forge','technology'],loaders:['forge'],versions:['1.20.1'],icon_url:'https://untrusted.example/icon.png'};
        return {ok:true,json:async()=>lastUrl.pathname.endsWith('/search')?{hits:[item],total_hits:1}:item};
    }
    const plugin={name:'WorldEdit',namespace:{owner:'EngineHub',slug:'WorldEdit'},supportedPlatforms:{PAPER:['1.20.1']},description:'World editing',stats:{downloads:10},avatarUrl:'https://hangarcdn.papermc.io/avatars/test.webp'};
    return {ok:true,json:async()=>lastUrl.pathname.endsWith('/projects')?{result:[plugin],pagination:{count:1}}:plugin};
};
(async()=>{
    const mods=await catalog.search({query:'Create',version:'1.20.1',loader:'forge'});
    const facets=JSON.parse(lastUrl.searchParams.get('facets'));assert.deepEqual(facets,[['project_type:mod'],['versions:1.20.1'],['categories:forge']]);assert.equal(mods.items[0].icon,null);
    const plugins=await catalog.search({source:'hangar',query:'WorldEdit'});assert.equal(lastUrl.searchParams.get('q'),'WorldEdit');assert.equal(lastUrl.searchParams.get('platform'),'PAPER');assert.equal(plugins.items[0].id,'EngineHub/WorldEdit');assert.equal(plugins.items[0].kind,'plugin');
    assert.throws(()=>catalog.projectId('hangar','../../secrets'),error=>error.status===400);
    assert.throws(()=>catalog.projectId('other','https://127.0.0.1'),error=>error.status===400);
    await assert.rejects(catalog.project('modrinth','missing'),error=>error.status===404);
    await assert.rejects(catalog.project('modrinth','failure'),error=>error.status===502);
    await assert.rejects(catalog.project('modrinth','pack'),error=>error.status===400);
    console.log('PASS catalog facets, Paper normalization, unsafe IDs/icons, missing projects and upstream failures');
})().then(()=>{global.fetch=originalFetch;},error=>{global.fetch=originalFetch;console.error(error);process.exitCode=1;});
