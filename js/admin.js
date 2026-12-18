import { initWebsiteEditor } from './website.js';
import { initCommunity } from './community.js';
import { showToast, confirmAction, promptAction } from './feedback.js';
import { initTheme, bindThemeToggle } from './theme.js';
import { sha256 } from './crypto.js';
import { initWorkspace } from './workspace.js';

        import { getToken, getCurrentUser, logout, getCsrfToken, initNavProfile, authFetch, fetchProfile } from './auth.js';

        initTheme(); bindThemeToggle(); initWorkspace();
        initNavProfile();

        const $ = (id) => document.getElementById(id);
        const msgEl = $('admin-msg');
        let msgTimer = null;

        // ---------- 通用工具 ----------
        function showMsg(text) { showToast(text); }
        function showErr(text) { showToast(text, {type:'error'}); }
        const escapeHtml = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const escapeAttr = escapeHtml;
        function fmDate(t) {
            if (!t) return '';
            const d = new Date(t);
            if (isNaN(d)) return '';
            const p = n => String(n).padStart(2, '0');
            return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
        }
        function fmtSize(bytes) {
            if (bytes == null) return '-';
            if (bytes < 1024) return bytes + ' B';
            if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
            return (bytes / 1024 / 1024).toFixed(2) + ' MB';
        }

        // ---------- 鉴权 ----------
        let verifiedAdminId = null;
        if (!getToken()) {
            localStorage.setItem('ctmc_admin_redirect', '1');
            window.location.href = '/login.html';
        }
        $('nav-logout').addEventListener('click', (e) => { e.preventDefault(); logout(); window.location.href = '/login.html'; });

        async function authAdmin(url, options = {}) {
            return authFetch(url, options);
        }

        // ---------- 标签页切换 ----------
        function showSection(name) {
            if (!['overview','users','settings','backups','requests','tickets'].includes(name)) return;
            history.replaceState(null, '', '#' + name);
            document.title = ({overview:'后台概览',users:'用户管理',settings:'系统设置',backups:'数据备份',requests:'添加申请',tickets:'工单管理'})[name] + ' - GCMC';
            document.querySelectorAll('.admin-nav-item').forEach(n =>
                n.classList.toggle('active', n.dataset.tab === name));
            document.querySelectorAll('.admin-tab').forEach(t =>
                t.classList.toggle('active', t.id === `tab-${name}`));
            if (name === 'users') loadUsers();
            if (name === 'settings') loadSettings();
            if (name === 'backups') loadBackups();
            if (['requests','tickets'].includes(name)) community.load(name);
        }
        document.querySelectorAll('.admin-nav-item').forEach(n =>
            n.addEventListener('click', () => showSection(n.dataset.tab)));

        // 概览快捷操作（执行动作而非仅跳转）
        document.querySelectorAll('[data-go-tab]').forEach(btn =>
            btn.addEventListener('click', (e) => {
                if (btn.dataset.goTab === 'backups') {
                    // 立即备份
                    const t = btn.textContent.trim();
                    if (t.includes('立即备份')) { createBackup(); return; }
                }
                showSection(btn.dataset.goTab);
            }));

        // ---------- 概览 ----------
        let usersCache = [];
        let backupsCache = [];

        async function loadOverview() {
            try {
                const [userResult, backupResult] = await Promise.allSettled([
                    authAdmin('/api/admin/users'),
                    authAdmin('/api/admin/backups')
                ]);
                if (userResult.status === 'rejected') throw userResult.reason;
                const ud = userResult.value;
                const bd = backupResult.status === 'fulfilled' ? backupResult.value : {backups: backupsCache};
                if (backupResult.status === 'rejected') showErr('备份列表暂时无法加载：' + backupResult.reason.message);
                usersCache = ud.users || [];
                renderUsers();
                backupsCache = bd.backups || [];
                const admins = usersCache.filter(u => u.role === 'admin').length;
                const banned = usersCache.filter(u => u.status === 'banned').length;
                const twoFa = usersCache.filter(u => u.totp_enabled).length;
                $('ov-total').textContent = usersCache.length;
                $('ov-admin').textContent = admins;
                $('ov-banned').textContent = banned;
                $('ov-2fa').textContent = twoFa;

                const ovList = $('ov-backup-list');
                const recent = backupsCache.slice(0, 5);
                if (!recent.length) {
                    ovList.innerHTML = `<p class="admin-empty"><i class="fas fa-inbox"></i><br>暂无备份</p>`;
                } else {
                    ovList.innerHTML = recent.map(b => `
                        <div class="setting-row">
                            <div class="setting-info"><code>${escapeHtml(b.file)}</code><p>${fmtSize(b.size)} · ${fmDate(b.modified)}</p></div>
                        </div>`).join('');
                }
            } catch (e) { showErr('概览加载失败: ' + e.message); }
        }
        $('ov-refresh-btn').addEventListener('click', loadOverview);

        // ---------- 用户管理 ----------
        let roleFilter = '';
        let statusFilter = '';
        let userPage = 1;
        const USER_PAGE_SIZE = 12;
        function filteredUsers() {
            const kw = $('user-search').value.trim().toLowerCase();
            return usersCache.filter(u => {
                if (roleFilter && u.role !== roleFilter) return false;
                if (statusFilter && u.status !== statusFilter) return false;
                if (!kw) return true;
                return (u.username || '').toLowerCase().includes(kw) ||
                       (u.email || '').toLowerCase().includes(kw) ||
                       (u.nickname || '').toLowerCase().includes(kw);
            });
        }
        function renderUsers() {
            const tbody = $('user-tbody');
            const filtered = filteredUsers();
            const pageCount = Math.max(1, Math.ceil(filtered.length / USER_PAGE_SIZE));
            userPage = Math.min(userPage, pageCount);
            const list = filtered.slice((userPage - 1) * USER_PAGE_SIZE, userPage * USER_PAGE_SIZE);
            $('user-result-count').textContent = '共 ' + filtered.length + ' 位用户';
            $('user-page-info').textContent = userPage + ' / ' + pageCount;
            $('user-prev').disabled = userPage <= 1;
            $('user-next').disabled = userPage >= pageCount;
            if (!list.length) {
                tbody.innerHTML = `<tr><td colspan="8"><p class="admin-empty">没有匹配的用户</p></td></tr>`;
                return;
            }
            tbody.innerHTML = list.map(u => `
                <tr>
                    <td>
                        <div class="user-cell">
                            <strong>${escapeHtml(u.username)}</strong>
                            <small>${escapeHtml(u.email)}</small>
                        </div>
                    </td>
                    <td><span class="badge ${u.role === 'admin' ? 'admin' : 'user'}">${u.role === 'admin' ? '管理员' : '用户'}</span></td>
                    <td><span class="badge ${u.status === 'banned' ? 'banned' : 'active'}">${u.status === 'banned' ? '已封禁' : '正常'}</span></td>
                    <td>${u.totp_enabled ? '<span class="badge verified">已开启</span>' : '<span class="badge unverified">未开启</span>'}</td>
                    <td>${u.email_verified ? '<span class="badge verified">已验证</span>' : '<span class="badge unverified">未验证</span>'}</td>
                    <td>
                        ${u.mc_bound_count > 0
                            ? `<button class="icon-btn primary" title="查看MC绑定与背包" aria-label="查看MC绑定与背包" data-action="mc-bind" data-id="${u.id}"><i class="fas fa-address-card"></i></button><span class="badge verified" style="margin-left:0.3rem;">${u.mc_bound_count}个</span>`
                            : '<span class="badge unverified">未绑定</span>'}
                    </td>
                    <td style="font-size:0.8rem;color:var(--light-text-secondary);">${fmDate(u.created_at)}</td>
                    <td style="text-align:right;white-space:nowrap;">
                        <button class="icon-btn primary" title="切换角色" aria-label="切换角色" data-action="role" ${u.id === verifiedAdminId ? 'disabled' : ''} data-id="${u.id}"><i class="fas fa-user-shield"></i></button>
                        <button class="icon-btn success" title="${u.status === 'banned' ? '解封' : '封禁'}" aria-label="${u.status === 'banned' ? '解封' : '封禁'}" data-action="ban" ${u.id === verifiedAdminId ? 'disabled' : ''} data-id="${u.id}"><i class="fas ${u.status === 'banned' ? 'fa-unlock' : 'fa-ban'}"></i></button>
                        <button class="icon-btn primary" title="重置密码" aria-label="重置密码" data-action="resetpw" data-id="${u.id}"><i class="fas fa-key"></i></button>
                        ${u.totp_enabled ? `<button class="icon-btn" title="移除2FA" aria-label="移除2FA" data-action="disable2fa" data-id="${u.id}"><i class="fas fa-shield-alt"></i></button>` : ''}
                        ${u.email_verified ? `<button class="icon-btn" title="标记未验证" aria-label="标记未验证" data-action="unverify" data-id="${u.id}"><i class="fas fa-envelope"></i></button>` : `<button class="icon-btn success" title="标记已验证" aria-label="标记已验证" data-action="verify" data-id="${u.id}"><i class="fas fa-check-circle"></i></button>`}
                        <button class="icon-btn danger" title="删除用户" aria-label="删除用户" data-action="del" ${u.id === verifiedAdminId ? 'disabled' : ''} data-id="${u.id}"><i class="fas fa-trash"></i></button>
                    </td>
                </tr>`).join('');
        }
        function bindUserActions() {
            $('user-tbody').addEventListener('click', async (e) => {
            const actionButton = e.currentTarget;
                const btn = e.target.closest('.icon-btn');
                if (!btn || btn.disabled) return;
                const { action, id } = btn.dataset;
                const uid = parseInt(id);
                const u = usersCache.find(x => x.id === uid);
                if (!u) return;
                btn.disabled = true;
                try {
                    if (action === 'role') {
                        if (!await confirmAction('确认操作', `确定将 ${u.username} 的角色切换为${u.role === 'admin' ? '普通用户' : '管理员'}吗？`)) return;
                        const newRole = u.role === 'admin' ? 'user' : 'admin';
                        const d = await authAdmin(`/api/admin/users/${uid}/role`, { method: 'PUT', body: JSON.stringify({ role: newRole }) });
                        showMsg(d.message);
                    } else if (action === 'ban') {
                        if (u.status === 'banned') {
                            if (!await confirmAction('确认操作', `确定解封 ${u.username} 吗？`)) return;
                            const d = await authAdmin(`/api/admin/users/${uid}/unban`, { method: 'PUT' });
                            showMsg(d.message);
                        } else {
                            const reason = await promptAction('请输入', `请输入封禁 ${u.username} 的原因（默认为“管理员封禁”）：`);
                            if (reason === null) return;
                            if (!await confirmAction('确认操作', `确定封禁 ${u.username} 吗？`)) return;
                            const d = await authAdmin(`/api/admin/users/${uid}/ban`, { method: 'PUT', body: JSON.stringify({ reason }) });
                            showMsg(d.message);
                        }
                    } else if (action === 'resetpw') {
                        if (!await confirmAction('确认操作', `将为 ${u.username} 生成新的随机密码，确定继续？`)) return;
                        const d = await authAdmin(`/api/admin/users/${uid}/reset-password`, { method: 'POST' });
                        $('rp-value').value = d.newPassword || '';
                        $('reset-pw-modal').classList.add('show');
                        showMsg(d.message);
                    } else if (action === 'disable2fa') {
                        if (!await confirmAction('确认操作', `确定移除 ${u.username} 的 2FA 吗？`)) return;
                        const d = await authAdmin(`/api/admin/users/${uid}/disable-2fa`, { method: 'POST' });
                        showMsg(d.message);
                    } else if (action === 'unverify') {
                        if (!await confirmAction('确认操作', `确定将 ${u.username} 的邮箱标记为未验证吗？`)) return;
                        const d = await authAdmin(`/api/admin/users/${uid}/email-verified`, { method: 'PUT', body: JSON.stringify({ verified: false }) });
                        showMsg(d.message);
                    } else if (action === 'verify') {
                        if (!await confirmAction('确认操作', `确定将 ${u.username} 的邮箱标记为已验证吗？`)) return;
                        const d = await authAdmin(`/api/admin/users/${uid}/email-verified`, { method: 'PUT', body: JSON.stringify({ verified: true }) });
                        showMsg(d.message);
                    } else if (action === 'del') {
                        if (!await confirmAction('确认操作', `确定删除用户 ${u.username} 吗？此操作不可撤销！`)) return;
                        const d = await authAdmin(`/api/admin/users/${uid}`, { method: 'DELETE' });
                        showMsg(d.message);
                    } else if (action === 'mc-bind') {
                        await openMcPanel(uid);
                        return; // 不触发 loadUsers
                    }
                } catch (err) { showErr(err.message); }
                finally { btn.disabled = false; }
                await Promise.all([loadUsers(), loadOverview()]);
            });
        }
        async function loadUsers() {
            try {
                const d = await authAdmin('/api/admin/users');
                usersCache = d.users || [];
                renderUsers();
            } catch (e) { $('user-tbody').innerHTML = `<tr><td colspan="8"><p class="admin-empty">${escapeHtml(e.message)}</p></td></tr>`; }
        }
        $('user-search').addEventListener('input', () => { userPage = 1; renderUsers(); });
        $('user-prev').addEventListener('click', () => { userPage--; renderUsers(); });
        $('user-next').addEventListener('click', () => { userPage++; renderUsers(); });
        $('users-refresh').addEventListener('click', loadUsers);
        $('role-filter').addEventListener('change', (e) => { roleFilter = e.target.value; userPage = 1; renderUsers(); });
        $('status-filter').addEventListener('change', (e) => { statusFilter = e.target.value; userPage = 1; renderUsers(); });

        // 新增用户
        function openCreateModal() {
            $('cu-username').value = ''; $('cu-email').value = ''; $('cu-password').value = '';
            $('cu-nickname').value = ''; $('cu-role').value = 'user'; $('cu-verified').checked = false;
            $('create-user-modal').classList.add('show');
        }
        $('create-user-btn').addEventListener('click', openCreateModal);
        document.querySelectorAll('[data-close-modal]').forEach(btn =>
            btn.addEventListener('click', () => btn.closest('.modal-mask').classList.remove('show')));
        document.querySelectorAll('.modal-mask').forEach(m =>
            m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('show'); }));
        $('cu-confirm').addEventListener('click', async (e) => {
            const actionButton = e.currentTarget;
            if (!$('cu-username').value.trim() || !$('cu-email').value.trim() || $('cu-password').value.length < 6 || $('cu-password').value.length > 128) { showErr('请填写用户名、有效邮箱和 6–128 位密码'); return; }
            actionButton.disabled = true;
            try {
                const d = await authAdmin('/api/admin/users', {
                    method: 'POST',
                    body: JSON.stringify({
                        username: $('cu-username').value.trim(),
                        email: $('cu-email').value.trim(),
                        password: await sha256($('cu-password').value),
                        nickname: $('cu-nickname').value.trim(),
                        role: $('cu-role').value,
                        emailVerified: $('cu-verified').checked
                    })
                });
                showMsg(d.message);
                $('create-user-modal').classList.remove('show');
                loadUsers(); loadOverview();
            } catch (err) { showErr(err.message); }
            finally { actionButton.disabled = false; }
        });

        // ---------- MC账号绑定 / 背包查询 ----------
        // 物品 id -> 图标文件名（去掉 minecraft: 前缀）
        function iconName(itemId) {
            return String(itemId).replace(/^minecraft:/, '') + '.png';
        }
        async function openMcPanel(uid) {
            $('mc-modal').classList.add('show');
            $('mc-bindings').innerHTML = '<p class="loading-line">加载中…</p>';
            try {
                const d = await authAdmin(`/api/admin/users/${uid}/inventory-bindings`);
                $('mc-user-sub').textContent = `玩家：${d.username} · 绑定游戏账号 ${(d.bindings || []).length} 个`;
                const bindings = d.bindings || [];
                if (!bindings.length) {
                    $('mc-bindings').innerHTML = `<p class="admin-empty"><i class="fas fa-address-card"></i><br>该用户未绑定任何游戏账号</p>`;
                    return;
                }
                $('mc-bindings').innerHTML = '<ul class="bind-list">' + bindings.map((b, i) => `
                    <li style="display:flex;justify-content:space-between;align-items:center;gap:0.6rem;">
                        <div>
                            <strong>${escapeHtml(b.game_username)}</strong>
                            <small>${b.uuid ? 'UUID: ' + escapeHtml(b.uuid) : '尚未同步UUID'} · ${b.bound_at ? '绑定于 ' + fmDate(b.bound_at) : ''}</small>
                        </div>
                        <button type="button" class="auth-btn small" data-inv-user="${escapeAttr(b.game_username)}"><i class="fas fa-box-open"></i> 查询背包</button>
                    </li>`).join('') + '</ul>';
                $('mc-bindings').querySelectorAll('[data-inv-user]').forEach(btn =>
                    btn.addEventListener('click', () => openInv(btn.dataset.invUser)));
            } catch (e) {
                $('mc-bindings').innerHTML = `<p class="admin-empty">${escapeHtml(e.message)}</p>`;
            }
        }

        async function openInv(gameUsername) {
            $('inv-sub').textContent = `正在查询 ${gameUsername} 的背包数据…`;
            $('inv-body').innerHTML = '<p class="loading-line">加载中…</p>';
            $('inv-modal').classList.add('show');
            try {
                const d = await authAdmin(`/api/inventory/${encodeURIComponent(gameUsername)}`);
                $('inv-sub').textContent = `玩家：${d.playerName} · 更新于 ${fmDate(d.updatedAt)}`;
                // 图标在打开 Modal 的 DOM 已被替换前先显示
                const slot = (item) => {
                    if (!item) return '';
                    const dmg = (item.maxDamage && item.damage != null && item.damage > 0)
                        ? `<span class="dmg" title="耐久 ${item.maxDamage - item.damage}/${item.maxDamage}">${item.maxDamage - item.damage}</span>` : '';
                    return `<div class="inv-slot" title="${escapeAttr(`${item.name}${item.enchantments && item.enchantments.length ? '（已附魔）' : ''}`)}">
                        <img src="/api/inventory/item-icon/${encodeURIComponent(iconName(item.id))}" alt="" loading="lazy"
                            onerror="this.style.visibility='hidden'">
                        <span class="nm">${escapeHtml(item.name)}</span>
                        ${parseInt(item.count) > 1 ? `<span class="cnt">${item.count}</span>` : ''}
                        ${dmg}</div>`;
                };
                const section = (title, arr) => arr && arr.some(Boolean)
                    ? `<div class="inv-section"><h4>${title}</h4><div class="inv-grid">${arr.map(slot).join('')}</div></div>` : '';
                $('inv-body').innerHTML = `
                    <div class="inv-stats">
                        <div class="inv-stat"><div class="v">${d.health ?? '-'}</div><div class="k">生命值</div></div>
                        <div class="inv-stat"><div class="v">${d.foodLevel ?? '-'}</div><div class="k">饱食度</div></div>
                        <div class="inv-stat"><div class="v">${d.xpLevel ?? '-'}</div><div class="k">经验等级</div></div>
                        <div class="inv-stat"><div class="v">${d.itemCount ?? '-'}</div><div class="k">物品总数</div></div>
                    </div>
                    ${section('护甲（装备栏）', d.armor)}
                    ${section('副手（装备栏）', d.offhand)}
                    ${section('快捷栏（0-8）', d.hotbar)}
                    ${section('主物品栏（9-35）', d.main)}`;
            } catch (e) {
                $('inv-body').innerHTML = `<p class="admin-empty">${escapeHtml(e.message)}</p>`;
            }
        }

        // ---------- 系统设置 ----------
        async function loadSettings() {
            const list = $('settings-list');
            list.innerHTML = '<p class="loading-line">加载中…</p>';
            try {
                const d = await authAdmin('/api/admin/settings');
                const entries = Object.values(d.settings || {});
                if (!entries.length) {
                    list.innerHTML = `<p class="admin-empty">暂无设置项</p>`;
                    return;
                }
                list.innerHTML = entries.map(s => `
                    <div class="setting-row" data-key="${escapeAttr(s.key)}" data-secret="${s.isSecret ? '1' : '0'}">
                        <div class="setting-info">
                            <code>${escapeHtml(s.key)}</code>
                            <p>${escapeHtml(s.description || '')}</p>
                        </div>
                        ${s.isSecret
                            ? `<input class="setting-auth" type="password" autocomplete="new-password" value="" placeholder="${s.hasValue ? '已配置，留空则不修改' : '未配置，输入后保存'}">`
                            : `<input class="setting-auth" value="${escapeAttr(s.value || '')}" placeholder="留空则清空">`
                        }
                    </div>`).join('');
                list.querySelectorAll('.setting-auth').forEach(inp => {
                    inp.addEventListener('change', async () => {
                        const row = inp.closest('.setting-row');
                        const key = row.dataset.key;
                        const isSecret = row.dataset.secret === '1';
                        const value = inp.value;
                        const body = { key };
                        // 敏感项：仅输入了新值才提交，留空表示不修改（不回显、不显示明文）
                        if (!isSecret || value.trim()) body.value = value;
                        try {
                            await authAdmin('/api/admin/settings', {
                                method: 'PUT',
                                body: JSON.stringify(body)
                            });
                            showMsg(isSecret ? `已保存 ${key}` : `已保存 ${key}: ${value || '(空)'}`);
                        } catch (err) { showErr(`保存 ${key} 失败: ${err.message}`); loadSettings(); }
                    });
                });
            } catch (e) { list.innerHTML = `<p class="admin-empty">${escapeHtml(e.message)}</p>`; }
        }
        $('set-refresh-btn').addEventListener('click', loadSettings);

        const loadWebsite = initWebsiteEditor();
        // ---------- 设置子页签 ----------
        document.querySelectorAll('#settings-subtabs .admin-subtab').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('#settings-subtabs .admin-subtab')
                    .forEach(b => b.classList.toggle('active', b === btn));
                const sub = btn.dataset.sub;
                $('sub-general').style.display = sub === 'general' ? '' : 'none';
                $('sub-smtp').style.display = sub === 'smtp' ? '' : 'none';
                $('sub-website').style.display = sub === 'website' ? '' : 'none';
                if (sub === 'website') loadWebsite();
                if (sub === 'smtp') loadSmtp();
            });
        });

        // ---------- SMTP 邮件配置 ----------
        async function loadSmtp() {
            try {
                const d = await authAdmin('/api/admin/smtp-config');
                const s = d.smtp || {};
                $('mail-provider').value = s.provider || 'api';
                $('mail-api-url').value = s.apiUrl || '';
                $('mail-api-token').value = '';
                $('mail-token-hint').textContent = s.hasApiToken ? '（已配置）' : '（未配置）';
                $('smtp-host').value = s.host || '';
                $('smtp-port').value = s.port ?? 587;
                $('smtp-secure').value = s.secure ? '1' : '0';
                $('smtp-user').value = s.user || '';
                $('smtp-pass').value = ''; // 不回显密码；留空表示保持原密码
                $('smtp-from').value = s.from || '';
                $('smtp-pass-hint').textContent = s.hasPass ? '（已配置密码，留空保持原密码）' : '（未配置）';
            } catch (e) { showErr('SMTP 配置加载失败: ' + e.message); }
        }
        // 显示 / 隐藏密码
        $('smtp-pass-toggle').addEventListener('click', () => {
            const inp = $('smtp-pass');
            const isPw = inp.type === 'password';
            inp.type = isPw ? 'text' : 'password';
            $('smtp-pass-toggle').textContent = isPw ? '隐藏' : '显示';
        });
        $('smtp-save-btn').addEventListener('click', async (e) => {
            const actionButton = e.currentTarget;
            actionButton.disabled = true;
            try {
                const pass = $('smtp-pass').value;
                const body = {
                    smtp_provider: $('mail-provider').value,
                    smtp_api_url: $('mail-api-url').value.trim(),
                    smtp_api_token: $('mail-api-token').value,
                    smtp_host: $('smtp-host').value.trim(),
                    smtp_port: $('smtp-port').value.trim(),
                    smtp_secure: $('smtp-secure').value,
                    smtp_user: $('smtp-user').value.trim(),
                    smtp_from: $('smtp-from').value.trim(),
                };
                // 密码：仅当用户输入了新密码才提交，留空表示不修改
                if (pass.trim()) body.smtp_pass = pass;
                const d = await authAdmin('/api/admin/smtp-config', { method: 'PUT', body: JSON.stringify(body) });
                // 保存成功后不清空密码框，避免用户误以为密码未保存
                $('mail-api-token').value = '';
                $('mail-token-hint').textContent = d.smtp?.hasApiToken ? '（已配置）' : '（未配置）';
                $('smtp-pass-hint').textContent = d.smtp && d.smtp.hasPass ? '（已配置密码，留空保持原密码）' : '（未配置）';
                showMsg(pass.trim() ? d.message + '（密码已更新）' : d.message + '（密码未修改）');
            } catch (err) { showErr(err.message); }
            finally { actionButton.disabled = false; }
        });
        $('smtp-test-btn').addEventListener('click', async (e) => {
            const actionButton = e.currentTarget;
            const to = await promptAction('请输入', '请输入收件邮箱地址：');
            if (to === null) return; // 用户取消
            const email = to.trim();
            if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showErr('收件邮箱地址无效，请重试'); return; }
            actionButton.disabled = true;
            showMsg('正在发送测试邮件…');
            try {
                const d = await authAdmin('/api/admin/smtp-test', { method: 'POST', body: JSON.stringify({ to: email }) });
                showMsg(d.message);
            } catch (err) { showErr(err.message); }
            finally { actionButton.disabled = false; }
        });

        // ---------- 数据备份 ----------
        async function loadBackups() {
            const list = $('backup-list');
            list.innerHTML = '<p class="loading-line">加载中…</p>';
            try {
                const d = await authAdmin('/api/admin/backups');
                backupsCache = d.backups || [];
                const backups = backupsCache;
                if (!backups.length) {
                    list.innerHTML = '<p class="admin-empty">暂无备份，点击「立即备份」创建</p>';
                    return;
                }
                list.innerHTML = backups.map(b => `
                    <div class="setting-row">
                        <div class="setting-info"><code><i class="fas fa-database"></i> ${escapeHtml(b.file)}</code><p>${fmtSize(b.size)} · ${fmDate(b.modified)}</p></div>
                        <div class="admin-toolbar" style="margin:0;">
                            <button type="button" class="auth-btn secondary download-btn" data-file="${escapeAttr(b.file)}" style="padding:0.28rem 0.7rem;font-size:0.8rem;">下载</button>
                            <button type="button" class="auth-btn danger-outline restore-btn" data-file="${escapeAttr(b.file)}" style="padding:0.28rem 0.7rem;font-size:0.8rem;">恢复</button>
                        </div>
                    </div>`).join('');
                list.querySelectorAll('.download-btn').forEach(btn =>
                    btn.addEventListener('click', () => downloadBackup(btn.dataset.file)));
                list.querySelectorAll('.restore-btn').forEach(btn =>
                    btn.addEventListener('click', (e) => restoreNamed(btn.dataset.file, btn)));
            } catch (e) { list.innerHTML = `<p class="admin-empty">${escapeHtml(e.message)}</p>`; }
        }

        async function createBackup() {
            if ($('backup-btn').disabled) return;
            $('backup-btn').disabled = true;
            try {
                const d = await authAdmin('/api/admin/backups', { method: 'POST' });
                showMsg(`${d.message}（${fmtSize(d.size)}）`);
                loadOverview();
                loadBackups();
            } catch (e) { showErr(e.message); }
            finally { $('backup-btn').disabled = false; }
        }
        $('backup-btn').addEventListener('click', createBackup);
        $('refresh-btn').addEventListener('click', loadBackups);

        async function downloadBackup(file) {
            try {
                const res = await fetch(`/api/admin/backups/${encodeURIComponent(file)}`, {
                    headers: getToken() ? { 'Authorization': `Bearer ${getToken()}` } : {}
                });
                if (res.status === 401) { window.location.href = '/login.html'; return; }
                if (!res.ok) { const d = await res.json().catch(() => ({})); showErr(d.error || '下载失败'); return; }
                const blob = await res.blob();
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url; a.download = file; document.body.appendChild(a); a.click();
                a.remove(); URL.revokeObjectURL(url);
            } catch (e) { showErr('下载失败: ' + e.message); }
        }

        async function restoreNamed(file, btn) {
            if (!await confirmAction('确认操作', `确定将数据库恢复到备份「${file}」吗？\n恢复前会自动保存当前状态作为回退备份。`)) return;
            btn.disabled = true;
            showMsg('正在恢复…');
            try {
                const d = await authAdmin(`/api/admin/backups/restore/${encodeURIComponent(file)}`, { method: 'POST' });
                showMsg(`${d.message}${d.preBackup ? `（回退备份：${d.preBackup}）` : ''}`);
                loadBackups();
            } catch (e) { showErr(e.message); }
            finally { btn.disabled = false; }
        }

        $('restore-upload-btn').addEventListener('click', async (e) => {
            const actionButton = e.currentTarget;
            const fileInput = $('restore-file');
            if (!fileInput.files || !fileInput.files[0]) { showErr('请先选择 .db 备份文件'); return; }
            const file = fileInput.files[0];
            if (!/\.db$/i.test(file.name)) { showErr('仅支持 .db 数据库备份文件'); return; }
            if (!await confirmAction('确认操作', '确定用所选文件恢复数据库吗？恢复前会自动保存当前状态作为回退备份。')) return;
            actionButton.disabled = true;
            showMsg('正在上传并恢复…');
            try {
                const fd = new FormData();
                fd.append('backup', file);
                const headers = {};
                if (getToken()) headers['Authorization'] = `Bearer ${getToken()}`;
                const csrf = await getCsrfToken();
                if (csrf) headers['X-CSRF-Token'] = csrf;
                const res = await fetch('/api/admin/backups/restore', { method: 'POST', headers, body: fd });
                const d = await res.json().catch(() => ({}));
                if (res.status === 401) { window.location.href = '/login.html'; return; }
                if (!res.ok) throw new Error(d.error || '恢复失败');
                showMsg(`${d.message}${d.preBackup ? `（回退备份：${d.preBackup}）` : ''}`);
                fileInput.value = '';
                loadBackups();
            } catch (e2) { showErr(e2.message); }
            finally { actionButton.disabled = false; }
        });

        // ---------- 初始化 ----------
        renderUsers();
        bindUserActions();
        async function initializeAdmin() {
            try {
                const verifiedUser = await fetchProfile();
                if (verifiedUser.role !== 'admin') { window.location.href = '/profile.html'; return; }
                verifiedAdminId = verifiedUser.id;
                community.summary();
                initNavProfile();
                document.getElementById('admin-operator').textContent = verifiedUser.nickname || verifiedUser.username;
                await loadOverview();
                showSection(location.hash.slice(1) || 'overview');
            } catch (error) { showErr('后台加载失败：' + error.message); }
        }
        initializeAdmin();
        window.addEventListener('hashchange', () => showSection(location.hash.slice(1) || 'overview'));

const community = initCommunity({staff:true,navigate:showSection});
