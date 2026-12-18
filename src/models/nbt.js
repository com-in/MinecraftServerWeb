const {getItemName,getMaxDamage} = require('./items');
const nbt = require('prismarine-nbt');
const zlib = require('node:zlib');

module.exports = async function parseDat(data) {
    if (data[0] === 31 && data[1] === 139) {
        data = zlib.gunzipSync(data, {maxOutputLength: 32 * 1024 * 1024});
    }
    const result = await nbt.parse(data, 'big');
    // prismarine-nbt v2 返回 { parsed, type, metadata }，需要取 .parsed
    const rootTag = result.parsed || result;
    const root = rootTag.value;
    if (!root) return null;

    const invData = parseInventoryNbt(root.Inventory);

    // 使用 ?? 而非 ||，避免 0（死亡时 health=0）被错误回退到默认值
    const health = root.Health?.value ?? root.health?.value ?? 20;
    const foodLevel = root.foodLevel?.value ?? 20;
    const xpLevel = root.XpLevel?.value ?? root.XpP?.value ?? 0;
    const xpProgress = root.XpP?.value ?? 0;
    const xpTotal = root.XpTotal?.value ?? 0;


    return { health, foodLevel, xpLevel, xpProgress, xpTotal, items: invData };
}

function parseInventoryNbt(invList) {
    if (!invList || !Array.isArray(invList.value?.value)) return [];

    // 判断 NBT 模式：big 模式下 entry 没有 type 包装，直接是 compound 内容
    const firstEntry = invList.value.value[0];
    const isBigMode = firstEntry && !firstEntry.type;

    const items = [];
    for (const entry of invList.value.value) {
        if (!entry) continue;

        // big 模式：entry 直接就是 { Slot: {...}, id: {...}, ... }
        // little 模式：entry = { type: 'compound', value: { Slot: {...}, id: {...}, ... } }
        const compound = isBigMode ? entry : (entry.type === 'compound' ? entry.value : null);
        if (!compound) continue;

        const id = compound.id?.value;
        if (!id) continue;

        // Slot 兼容大写和小写格式
        const slot = (compound.Slot || compound.slot)?.value;
        // Minecraft 1.21+ 使用小写 count，旧版使用大写 Count
        const count = compound.count?.value || compound.Count?.value || 1;

        // Minecraft 1.21+ 使用 components，旧版使用 tag
        const tag = compound.tag?.value;
        const components = compound.components?.value;

        let damage = 0, displayName = null, lore = [], enchantments = [];

        if (components) {
            // 新版 1.21+ components 格式
            damage = components['minecraft:damage']?.value || 0;

            // 附魔：新版是 map { enchant_id: { type: 'int', value: level } }
            const enchComp = components['minecraft:enchantments']?.value;
            if (enchComp && typeof enchComp === 'object') {
                for (const [enchId, enchVal] of Object.entries(enchComp)) {
                    enchantments.push({ id: enchId, lvl: enchVal?.value || 1 });
                }
            }

            // 自定义名称
            const customName = components['minecraft:custom_name']?.value;
            if (customName) {
                displayName = extractTextComponent(customName);
            }

            // Lore
            const loreComp = components['minecraft:lore']?.value;
            if (loreComp?.value && Array.isArray(loreComp.value)) {
                lore = loreComp.value.map(l => extractTextComponent(l?.value || l) || l);
            }
        } else if (tag) {
            // 旧版 tag 格式
            if (tag.Damage) damage = tag.Damage.value;
            if (tag.display?.value) {
                const display = tag.display.value;
                const nameJson = display.Name?.value;
                if (nameJson) {
                    try { displayName = JSON.parse(nameJson).text || nameJson; } catch { displayName = nameJson; }
                }
                if (display.Lore?.value?.value) {
                    lore = display.Lore.value.value.map(l => {
                        try { return JSON.parse(l).text || l; } catch { return l; }
                    });
                }
            }
            if (tag.Enchantments?.value?.value) {
                enchantments = tag.Enchantments.value.value.map(e => ({
                    id: e.id?.value || '', lvl: e.lvl?.value || 1
                }));
            }
        }

        // 解析容器内物品（潜影盒 / 收纳袋 / 末影箱等）
        const containerItems = extractContainerItems(tag);

        items.push({
            slot, id, name: displayName || getItemName(id),
            count, damage, maxDamage: getMaxDamage(id), lore, enchantments,
            containerItems: containerItems.length ? containerItems : undefined
        });
    }
    return items;
}

// 提取 Minecraft JSON 文本组件中的纯文本
function extractTextComponent(comp) {
    if (!comp) return null;
    if (typeof comp === 'string') {
        try { const p = JSON.parse(comp); return extractTextComponent(p); } catch { return comp; }
    }
    // 处理 { text: '...', extra: [...] } 结构
    let result = comp.text?.value || '';
    if (comp.extra?.value?.value && Array.isArray(comp.extra.value.value)) {
        for (const part of comp.extra.value.value) {
            const partComp = part;
            result += partComp.text?.value || '';
        }
    }
    return result || null;
}

// 从物品 tag 中提取容器内物品（潜影盒/收纳袋/末影箱等）
// 不同版本格式不同：1.20+ 用 components，1.20- 用 BlockEntityTag.Items / Items
function extractContainerItems(tag) {
    if (!tag) return [];
    const items = [];
    // 候选路径：tag.BlockEntityTag.Items（旧版）/ tag.Items（部分旧版）
    let rawItems = null;
    if (tag.BlockEntityTag?.value?.Items?.value?.value) {
        rawItems = tag.BlockEntityTag.value.Items.value.value;
    } else if (tag.Items?.value?.value) {
        rawItems = tag.Items.value.value;
    }
    if (!Array.isArray(rawItems)) return items;

    for (const raw of rawItems) {
        const id = raw.id?.value || raw.id;
        if (!id) continue;
        let count = 1;
        if (raw.Count?.value !== undefined) {
            count = typeof raw.Count.value === 'object' ? Number(raw.Count.value.value || 1) : (raw.Count.value | 0);
        }
        const innerTag = raw.tag?.value || raw.tag;
        const inner = parseItemTag(innerTag);
        items.push({
            id,
            name: inner.name || getItemName(id),
            count,
            enchantments: inner.enchantments,
            lore: inner.lore,
        });
    }
    return items;
}

// 解析单个 item 的 tag 字段（容器内物品的辅助函数）
function parseItemTag(tag) {
    const result = { name: '', enchantments: [], lore: [] };
    if (!tag) return result;
    if (tag.display?.value) {
        const display = tag.display.value;
        if (display.Name?.value) result.name = extractTextComponent(display.Name.value) || '';
        if (display.Lore?.value?.value) {
            result.lore = display.Lore.value.value.map(l => {
                try { return JSON.parse(l).text || l; } catch { return l; }
            });
        }
    }
    if (tag.Enchantments?.value?.value) {
        result.enchantments = tag.Enchantments.value.value.map(e => ({
            id: e.id?.value || '', lvl: e.lvl?.value || 1
        }));
    }
    return result;
}
