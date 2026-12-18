let getEnchantName, getItemName, getItemIconUrl;
async function loadItemNames() {
    ({ getEnchantName, getItemName, getItemIconUrl } = await import('./item-names.js'));
}
import { initCommunity } from './community-entry.js';
import { initWorkspace, protectSubmit } from './workspace.js';

        import { initTheme, bindThemeToggle } from './theme.js';
        import { showToast, confirmAction as showConfirm, promptAction as showPrompt } from './feedback.js';
        import { sha256 } from './crypto.js';
        import {
            authFetch, isLoggedIn, initNavProfile, fetchProfile, changePassword, deleteAccount, logout, updateProfile,
            setup2FA, enable2FA, disable2FA, sendVerification, verifyEmail,
            getSessions, revokeSession, getLoginHistory, getActivityLog,
            adminFetchUsers, adminChangeRole, adminBanUser, adminUnbanUser, adminResetPassword, adminUnlockUser, adminDeleteUser,
            adminCreateUser, adminSetEmailVerified, adminDisable2FA, adminSetPassword, adminGetUserInventoryBindings,
            verifyGameAccount, bindGameAccount, unbindGameAccount, getGameBindings, generateVerifyCode,
            changeEmail,
            fetchSettings, updateSetting,
            uploadAvatar, deleteAvatar, getInventory
        } from './auth.js';

        initTheme(); bindThemeToggle();
        initNavProfile();
        initWorkspace();
        document.getElementById('sidebar-avatar').addEventListener('click', openAvatar);
        if (!isLoggedIn()) { window.location.href = '/login.html'; }

        let currentUser = {};

        // ===== 菜单导航 =====
        function switchPage(page) {
            if (!['overview','profile','mc','catalog','requests','tickets','notifications','security','sessions','logs'].includes(page)) return;
            document.querySelectorAll('.page-panel').forEach(p => p.style.display = 'none');
            const panel = document.getElementById('page-' + page);
            if (!panel || !document.querySelector(`.profile-menu [data-page="${page}"]`)) return;
            panel.style.display = '';
            history.replaceState(null, '', '#' + page);
            document.title = panel.querySelector('.section-title')?.textContent.trim() + ' - GCMC';
            document.querySelectorAll('.profile-menu a').forEach(a => a.classList.remove('active'));
            document.querySelector(`[data-page="${page}"]`).classList.add('active');

            if (page === 'overview') loadOverview();
            else initialOverview = null;
            if (page === 'profile') loadProfileInfo();
            if (page === 'security') load2FAStatus();
            if (page === 'sessions') loadSessions();
            if (page === 'logs') { loadLoginHistory(); loadActivityLog(); }
            if (page === 'admin') loadAdminUsers();
            if (page === 'settings') loadSettings();
            if (page === 'mc') loadMcAccount();
            if (['catalog','requests','tickets','notifications'].includes(page)) community.load(page);
        }

        document.querySelectorAll('.profile-menu a[data-page]').forEach(a => {
            a.addEventListener('click', e => {
                e.preventDefault();
                if (a.dataset.page === 'backend') { window.location.href = '/admin.html'; return; }
                switchPage(a.dataset.page);
            });
        });
        document.getElementById('menu-logout').addEventListener('click', logout);

        // ===== 侧栏用户卡片 =====
        function updateSidebar(u) {
            const avatarEl = document.getElementById('sidebar-avatar');
            if (u.avatar_url) {
                avatarEl.innerHTML = '';
                avatarEl.style.backgroundImage = `url(${u.avatar_url})`;
                avatarEl.style.backgroundSize = 'cover';
                avatarEl.style.backgroundPosition = 'center';
            } else {
                avatarEl.style.backgroundImage = '';
                avatarEl.style.backgroundSize = '';
                avatarEl.style.backgroundPosition = '';
                avatarEl.textContent = (u.username || '?').charAt(0).toUpperCase();
            }
            document.getElementById('sidebar-name').textContent = u.username;
            const nnEl = document.getElementById('sidebar-nickname');
            if (nnEl) nnEl.textContent = u.nickname || '';
            document.getElementById('sidebar-id').textContent = '#' + u.id;
            const roleBadge = document.getElementById('sidebar-role');
            roleBadge.textContent = u.role === 'admin' ? '管理员' : '用户';
            roleBadge.className = 'profile-role-badge ' + (u.role === 'admin' ? 'role-admin' : 'role-user');
            document.getElementById('sidebar-status').innerHTML = statusBadge(u.status);

            document.getElementById('workspace-name').textContent = u.nickname || u.username || '玩家';
            // Admin menu
            if (u.role === 'admin') { document.getElementById('menu-backend').style.display = ''; }
        }

        function statusBadge(status) {
            return status === 'banned'
                ? '<span class="status-badge badge-banned">已封禁</span>'
                : '<span class="status-badge badge-active">正常</span>';
        }

        // ===== 密码强度 =====
        document.getElementById('cp-new')?.addEventListener('input', e => {
            const pwd = e.target.value;
            const bars = document.querySelectorAll('#cp-strength .strength-bar');
            const hint = document.getElementById('cp-strength-hint');
            let score = 0;
            if (pwd.length >= 6) score++;
            if (pwd.length >= 10) score++;
            if (/[a-z]/.test(pwd) && /[A-Z]/.test(pwd)) score++;
            if (/[0-9]/.test(pwd)) score++;
            if (/[^a-zA-Z0-9]/.test(pwd)) score++;
            const labels = ['', '很弱', '较弱', '一般', '较强', '非常强'];
            const colors = ['', '#e74c3c', '#e74c3c', '#f39c12', '#2ecc71', '#27ae60'];
            bars.forEach((bar, i) => { bar.className = 'strength-bar'; if (i < score) bar.classList.add('level-' + score); });
            hint.textContent = pwd ? labels[score] : '';
            hint.style.color = colors[score];
        });

        // ===== 加载用户数据 =====
        let initialOverview;
        async function loadUser() {
            try {
                currentUser = await fetchProfile(value => { initialOverview=value; });
                updateSidebar(currentUser);
                if (initialOverview) community.summary(initialOverview.summary);
                else community.summary();
                const initialPage = location.hash.slice(1);
                switchPage(['overview','profile','mc','catalog','requests','tickets','notifications','security','sessions','logs'].includes(initialPage) ? initialPage : 'overview');
                document.getElementById('workspace-state').hidden = true;
            } catch (err) {
                // authFetch 已处理跳转；不要再次 logout 触发递归
                console.warn('[profile] loadUser failed:', err.message);
                const state = document.getElementById('workspace-state');
                state.hidden = false;
                state.querySelector('span').textContent = '账号加载失败：' + err.message;
                document.getElementById('sidebar-name').textContent = '加载失败';
            }
        }
        document.getElementById('profile-retry').addEventListener('click', loadUser);
        loadUser();

        // ===== 账号概览 =====
        async function loadOverview() {
            if (!currentUser.id) return;
            const u = currentUser;

            // 安全评分
            let score = 0;
            const items = [];
            if (u.totp_enabled) { score += 35; items.push({ done: true, text: '两步验证已开启' }); }
            else { items.push({ done: false, text: '未开启两步验证' }); }
            if (u.email_verified) { score += 35; items.push({ done: true, text: '邮箱已验证' }); }
            else { items.push({ done: false, text: '邮箱未验证' }); }
            score += 30; // password always set
            items.push({ done: true, text: '密码已设置' });

            document.getElementById('score-text').textContent = score;
            const circumference = 2 * Math.PI * 34;
            const offset = circumference - (score / 100) * circumference;
            document.getElementById('score-ring').setAttribute('stroke-dashoffset', offset);
            const ringColor = score >= 80 ? '#2ecc71' : score >= 50 ? '#f39c12' : '#e74c3c';
            document.getElementById('score-ring').setAttribute('stroke', ringColor);
            document.getElementById('score-text').style.color = ringColor;
            document.getElementById('security-checklist').innerHTML = items.map(i =>
                `<div class="sd-item ${i.done ? 'done' : 'todo'}"><i class="fas ${i.done ? 'fa-check-circle' : 'fa-circle'}"></i> ${i.text}</div>`
            ).join('');
            document.getElementById('ov-2fa').textContent = score + '分';
            document.getElementById('ov-2fa').style.color = ringColor;

            const snapshot = initialOverview;
            initialOverview = null;
            try {
                const data = snapshot || await authFetch('/api/auth/overview');
                document.getElementById('ov-sessions').textContent = data.sessions;
                document.getElementById('ov-logins').textContent = data.logins;
                if (!snapshot) community.summary(data.summary);
                loadGameBindings(data);
            } catch (error) { showToast(error.message, {type:'error'}); }

            // 注册天数
            if (u.created_at) {
                const created = new Date(String(u.created_at).replace(' ', 'T'));
                const days = Math.floor((Date.now() - created) / 86400000);
                document.getElementById('ov-days').textContent = Number.isFinite(days) ? Math.max(1, days) : '—';
            }

            // 绑定
            document.getElementById('bind-email').textContent = u.email;
            document.getElementById('bind-email-badge').innerHTML = u.email_verified
                ? '<span class="badge-verified">已验证</span>'
                : '<span class="badge-unverified" style="cursor:pointer;" id="bind-verify-link">未验证 →</span>';
            document.getElementById('bind-2fa-badge').innerHTML = u.totp_enabled
                ? '<span class="badge-verified" style="cursor:pointer;" id="bind-2fa-link">已启用</span>'
                : '<span class="badge-unverified" style="cursor:pointer;" id="bind-2fa-link">未启用 →</span>';

            document.getElementById('bind-verify-link')?.addEventListener('click', () => openEmailVerify());
            document.getElementById('bind-2fa-link')?.addEventListener('click', () => switchPage('security'));


        }

        // ===== 个人资料页 =====
        function loadProfileInfo() {
            const u = currentUser;
            document.getElementById('pi-username').textContent = u.username;
            document.getElementById('pi-nickname').innerHTML = escapeHtml(u.nickname || '未设置') + ' <button class="auth-btn secondary" id="pi-edit-btn" style="font-size:0.75rem;padding:0.3rem 0.7rem;">编辑</button>';
            document.getElementById('pi-email').innerHTML = escapeHtml(u.email || '') + ' ' + (u.email_verified ? '<span class="badge-verified">已验证</span>' : '<span class="badge-unverified" style="cursor:pointer;" id="pi-verify-link">未验证</span>') + ' <button class="auth-btn secondary" id="pi-email-edit-btn" style="font-size:0.75rem;padding:0.3rem 0.7rem;">修改</button>';
            document.getElementById('pi-role').textContent = u.role === 'admin' ? '管理员' : '普通用户';
            document.getElementById('pi-status').innerHTML = statusBadge(u.status);
            document.getElementById('pi-created').textContent = u.created_at || '—';

            // 头像
            const avatarImg = document.getElementById('pi-avatar-img');
            if (u.avatar_url) {
                avatarImg.innerHTML = `<img src="${escapeHtml(u.avatar_url)}" alt="头像" style="width:100%;height:100%;object-fit:cover;">`;
            } else {
                avatarImg.innerHTML = '';
                avatarImg.textContent = (u.username || '?').charAt(0).toUpperCase();
            }

            document.getElementById('pi-edit-btn')?.addEventListener('click', openNickname);
            document.getElementById('pi-verify-link')?.addEventListener('click', openEmailVerify);
            document.getElementById('pi-email-edit-btn')?.addEventListener('click', openChangeEmail);
            document.getElementById('pi-avatar-btn')?.addEventListener('click', openAvatar);
            loadGameBindings();
        }

        // 刷新个人资料页头像（无副作用，仅更新 DOM）
        function refreshProfileAvatar() {
            const avatarImg = document.getElementById('pi-avatar-img');
            if (!avatarImg) return;
            const u = currentUser;
            if (u.avatar_url) {
                avatarImg.innerHTML = `<img src="${escapeHtml(u.avatar_url)}" alt="头像" style="width:100%;height:100%;object-fit:cover;">`;
            } else {
                avatarImg.innerHTML = '';
                avatarImg.textContent = (u.username || '?').charAt(0).toUpperCase();
            }
        }

        // ===== 弹层管理 =====
        function showOverlay() { document.getElementById('overlay').style.display = ''; }
        function hideOverlay() { document.getElementById('overlay').style.display = 'none'; }
        function closeAllModals() {
            // 取消活跃的弹窗 Promise
            if (gamePollTimer) { clearInterval(gamePollTimer); gamePollTimer = null; }
            hideOverlay();
            ['nickname-panel','email-verify-panel','email-change-panel','game-bind-panel','avatar-panel','inventory-panel','create-user-panel','admin-set-password-panel','item-detail-popup'].forEach(id => {
                document.getElementById(id).style.display = 'none';
            });
        }

        // 修改昵称
        function openNickname() {
            showOverlay();
            document.getElementById('nickname-panel').style.display = '';
            document.getElementById('edit-nickname').value = currentUser.nickname || '';
            document.getElementById('nickname-error').textContent = '';
        }
        document.getElementById('edit-nickname-btn')?.addEventListener('click', openNickname);
        document.getElementById('cancel-nickname-btn').addEventListener('click', closeAllModals);
        document.getElementById('overlay').addEventListener('click', closeAllModals);
        document.getElementById('nickname-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            const n = document.getElementById('edit-nickname').value.trim();
            const errEl = document.getElementById('nickname-error');
            errEl.textContent = '';
            try {
                await updateProfile(n);
                showToast('昵称已更新');
                currentUser.nickname = n;
                updateSidebar(currentUser);
                closeAllModals();
                if (document.getElementById('page-profile').style.display !== 'none') loadProfileInfo();
            } catch (err) { errEl.textContent = err.message; }
        }));

        // ===== 头像修改 =====
        let avatarFile = null;
        function openAvatar() {
            showOverlay();
            const panel = document.getElementById('avatar-panel');
            panel.style.display = '';
            document.getElementById('avatar-error').textContent = '';
            document.getElementById('avatar-success').textContent = '';
            document.getElementById('avatar-upload-btn').disabled = true;
            avatarFile = null;

            // 预览当前头像
            const preview = document.getElementById('avatar-preview');
            if (currentUser.avatar_url) {
                preview.innerHTML = `<img src="${currentUser.avatar_url}" style="width:100%;height:100%;object-fit:cover;">`;
            } else {
                preview.innerHTML = '';
                preview.textContent = (currentUser.username || '?').charAt(0).toUpperCase();
            }
        }
        document.getElementById('cancel-avatar-btn').addEventListener('click', closeAllModals);

        document.getElementById('avatar-file-input').addEventListener('change', e => {
            const file = e.target.files[0];
            if (!file) return;
            if (file.size > 2 * 1024 * 1024) {
                document.getElementById('avatar-error').textContent = '文件大小不能超过 2MB';
                return;
            }
            avatarFile = file;
            document.getElementById('avatar-upload-btn').disabled = false;
            document.getElementById('avatar-error').textContent = '';
            // 预览
            const reader = new FileReader();
            reader.onload = ev => {
                document.getElementById('avatar-preview').innerHTML = `<img src="${ev.target.result}" style="width:100%;height:100%;object-fit:cover;">`;
            };
            reader.readAsDataURL(file);
        });

        document.getElementById('avatar-upload-btn').addEventListener('click', async () => {
            if (!avatarFile) return;
            const errEl = document.getElementById('avatar-error');
            const sucEl = document.getElementById('avatar-success');
            errEl.textContent = ''; sucEl.textContent = '';
            const btn = document.getElementById('avatar-upload-btn');
            btn.disabled = true; btn.textContent = '上传中...';
            try {
                const data = await uploadAvatar(avatarFile);
                sucEl.textContent = '头像上传成功！';
                currentUser.avatar_url = data.avatar_url;
                updateSidebar(currentUser);
                refreshProfileAvatar();
                setTimeout(() => closeAllModals(), 800);
            } catch (err) { errEl.textContent = err.message; }
            finally { btn.disabled = false; btn.textContent = '上传'; }
        });

        document.getElementById('avatar-delete-btn').addEventListener('click', async () => {
            if (!await showConfirm('删除头像', '确定恢复默认头像？')) return;
            const errEl = document.getElementById('avatar-error');
            const sucEl = document.getElementById('avatar-success');
            errEl.textContent = ''; sucEl.textContent = '';
            try {
                await deleteAvatar();
                sucEl.textContent = '已恢复默认头像';
                currentUser.avatar_url = '';
                updateSidebar(currentUser);
                refreshProfileAvatar();
                setTimeout(() => closeAllModals(), 800);
            } catch (err) { errEl.textContent = err.message; }
        });

        // ===== 修改邮箱 =====
        function openChangeEmail() {
            showOverlay();
            document.getElementById('email-change-panel').style.display = '';
            document.getElementById('new-email').value = currentUser.email || '';
            document.getElementById('email-change-pwd').value = '';
            document.getElementById('email-change-modal-error').textContent = '';
            document.getElementById('email-change-modal-success').textContent = '';
        }
        document.getElementById('cancel-email-change-btn').addEventListener('click', closeAllModals);
        document.getElementById('email-change-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            const newEmail = document.getElementById('new-email').value.trim();
            const password = document.getElementById('email-change-pwd').value;
            const errEl = document.getElementById('email-change-modal-error');
            const sucEl = document.getElementById('email-change-modal-success');
            errEl.textContent = ''; sucEl.textContent = '';
            if (!newEmail) { errEl.textContent = '请输入新邮箱'; return; }
            if (!password) { errEl.textContent = '请输入当前密码'; return; }
            try {
                // 与全站一致：密码客户端 SHA256 后传输（后端按 bcrypt(sha256) 校验）
                const result = await changeEmail(newEmail, await sha256(password));
                sucEl.textContent = result.message;
                currentUser.email = newEmail;
                currentUser.email_verified = false;
                updateSidebar(currentUser);
                // 刷新当前显示
                document.getElementById('pi-email').innerHTML = newEmail + ' <span class="badge-unverified" style="cursor:pointer;" id="pi-verify-link">未验证</span> <button class="auth-btn secondary" id="pi-email-edit-btn" style="font-size:0.75rem;padding:0.3rem 0.7rem;">修改</button>';
                document.getElementById('pi-verify-link')?.addEventListener('click', openEmailVerify);
                document.getElementById('pi-email-edit-btn')?.addEventListener('click', openChangeEmail);
                setTimeout(() => { closeAllModals(); loadOverview(); }, 1500);
            } catch (err) { errEl.textContent = err.message; }
        }));

        // 邮箱验证
        let verificationSending = false;
        async function requestVerification() {
            if (verificationSending) return;
            verificationSending = true;
            const button = document.getElementById('resend-code-btn');
            const hint = document.getElementById('verify-hint');
            const error = document.getElementById('verify-error');
            button.disabled = true;
            error.textContent = '';
            hint.textContent = '正在发送验证码，请稍候…';
            try {
                const result = await sendVerification();
                hint.textContent = result.deliveryStatus === 'unknown' ? result.message : '验证码已发送，请查收（有效期 10 分钟）';
            } catch (err) {
                hint.textContent = '';
                error.textContent = err.message;
            } finally {
                verificationSending = false;
                button.disabled = false;
            }
        }
        function openEmailVerify() {
            showOverlay();
            document.getElementById('email-verify-panel').style.display = '';
            document.getElementById('verify-code').value = '';
            document.getElementById('verify-error').textContent = '';
            document.getElementById('verify-success').textContent = '';
            requestVerification();
        }
        document.getElementById('resend-code-btn').addEventListener('click', requestVerification);
        document.getElementById('cancel-verify-btn').addEventListener('click', closeAllModals);
        document.getElementById('email-verify-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            const code = document.getElementById('verify-code').value.trim();
            const errEl = document.getElementById('verify-error');
            const sucEl = document.getElementById('verify-success');
            errEl.textContent = ''; sucEl.textContent = '';
            try {
                await verifyEmail(code);
                sucEl.textContent = '邮箱验证成功！';
                currentUser.email_verified = 1;
                updateSidebar(currentUser);
                // 立即刷新各页面的邮箱验证状态（概览评分、绑定徽章、个人资料）
                loadOverview();
                if (document.getElementById('page-profile').style.display !== 'none') loadProfileInfo();
                setTimeout(() => closeAllModals(), 800);
            } catch (err) { errEl.textContent = err.message; }
        }));

        // ===== 游戏账号绑定 =====
        let gamePollTimer = null;
        function showGameStep(n) {
            ['game-code-form','game-code-btn','game-pwd-btn','cancel-game-btn'].forEach(id => {
                const el = document.getElementById(id); if (el) el.closest ? null : null;
            });
            document.getElementById('game-bind-step1').style.display = n === 1 ? '' : 'none';
            document.getElementById('game-bind-step2').style.display = n === 2 ? '' : 'none';
            document.getElementById('game-bind-step3').style.display = n === 3 ? '' : 'none';
            document.getElementById('game-pwd-mode').style.display = n === 'pwd' ? '' : 'none';
            if (n !== 2) { if (gamePollTimer) clearInterval(gamePollTimer); gamePollTimer = null; }
        }
        function openGameBind() { showOverlay(); document.getElementById('game-bind-panel').style.display = ''; showGameStep(1); document.getElementById('game-verify-error').textContent = ''; }
        document.getElementById('cancel-game-btn').addEventListener('click', closeAllModals);
        document.getElementById('game-code-back-btn').addEventListener('click', () => { if (gamePollTimer) clearInterval(gamePollTimer); showGameStep(1); });
        document.getElementById('game-bind-close').addEventListener('click', () => { closeAllModals(); loadOverview(); });
        document.getElementById('game-pwd-btn').addEventListener('click', () => {
            const un = document.getElementById('game-username').value.trim();
            document.getElementById('game-pwd-username').value = un || '';
            document.getElementById('game-pwd-error').textContent = '';
            showGameStep('pwd');
        });
        document.getElementById('game-pwd-back-btn').addEventListener('click', () => showGameStep(1));

        // 验证码模式：获取验证码
        document.getElementById('game-code-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            const username = document.getElementById('game-username').value.trim();
            const errEl = document.getElementById('game-verify-error');
            const btn = document.getElementById('game-code-btn');
            errEl.textContent = '';
            btn.disabled = true; btn.textContent = '正在生成...';
            try {
                const data = await generateVerifyCode(username);
                document.getElementById('game-code-display').textContent = data.code;
                document.getElementById('game-cmd-display').innerHTML = (data.commands || [data.command]).map(c =>
                    `<div style="background:rgba(52,152,219,0.1);padding:0.3rem 0.6rem;border-radius:0.4rem;font-family:monospace;font-size:0.85rem;margin:0.15rem 0;">${c}</div>`
                ).join('');
                showGameStep(2);

                // 轮询检查绑定状态（每 3 秒检查一次）
                let attempts = 0;
                const maxAttempts = 100; // 5 分钟 / 3 秒 = 100 次
                gamePollTimer = setInterval(async () => {
                    attempts++;
                    if (attempts > maxAttempts) {
                        clearInterval(gamePollTimer);
                        document.getElementById('game-pending-status').innerHTML = '<span style="color:#e74c3c;">验证码已过期，请重新获取</span>';
                        return;
                    }
                    try {
                        const bindings = await getGameBindings();
                        if (bindings.bindings.some(b => b.game_username.toLowerCase() === username.toLowerCase())) {
                            clearInterval(gamePollTimer);
                            gamePollTimer = null;
                            showGameStep(3);
                            document.getElementById('game-bind-result').textContent = '已绑定: ' + username;
                        }
                    } catch { /* 忽略轮询错误 */ }
                }, 3000);
            } catch (err) { errEl.textContent = err.message; }
            finally { btn.disabled = false; btn.textContent = '获取验证码'; }
        }));

        // 密码模式
        document.getElementById('game-verify-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            const username = document.getElementById('game-pwd-username').value.trim();
            const password = document.getElementById('game-password').value;
            const errEl = document.getElementById('game-pwd-error');
            errEl.textContent = '';
            try {
                const hashedPwd = await sha256(password);
                await verifyGameAccount(username, hashedPwd);
                await bindGameAccount(username);
                showGameStep(3);
                document.getElementById('game-bind-result').textContent = '已绑定: ' + username;
            } catch (err) { errEl.textContent = err.message; }
        }));

        async function loadGameBindings(snapshot) {
            try {
                const data = snapshot || await getGameBindings();
                const piGameEl = document.getElementById('pi-game');
                if (data.bindings && data.bindings.length > 0) {
                    const names = data.bindings.map(b => b.game_username).join(', ');
                    if (piGameEl) piGameEl.textContent = names;
                } else {
                    if (piGameEl) piGameEl.innerHTML = '未绑定';
                }
            } catch { /* ignore */ }
        }

        window.unbindGame = async function(gameUsername) {
            if (!await showConfirm('解绑确认', `确定解绑 Minecraft 账号 ${gameUsername}？`)) return;
            try { await unbindGameAccount(gameUsername); showToast('已解绑 ' + gameUsername); loadOverview(); } catch (err) { showToast(err.message, { type: 'error' }); }
        };

        // ===== 背包查看 =====

        function renderItem(item) {
            if (!item) return '<div class="inv-slot empty"></div>';
            const pct = item.maxDamage ? Math.round((1 - item.damage / item.maxDamage) * 100) : 100;
            const dmgColor = pct > 60 ? '#2ecc71' : pct > 20 ? '#f39c12' : '#e74c3c';
            const ench = item.enchantments?.length ? '<span class="inv-ench-mark">&#10022;</span>' : '';
            const iconUrl = getItemIconUrl(item.id);
            const label = item.name || (item.id && getItemName(item.id)) || '未知物品';
            const itemData = encodeURIComponent(JSON.stringify(item));
            return `<div class="inv-slot" data-item="${itemData}" title="${escapeHtml(label)}${item.count > 1 ? ' x' + item.count : ''}">
                <img src="${iconUrl}" alt="${escapeHtml(label)}" class="inv-icon" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='';">
                <span class="inv-name-fallback" style="display:none;">${ench}${escapeHtml(String(label).substring(0,4))}</span>
                ${item.count > 1 ? `<span class="inv-count">${item.count}</span>` : ''}
                ${item.damage > 0 && item.maxDamage ? `<div class="inv-dmg-bar" style="background:${dmgColor};width:${pct}%;"></div>` : ''}
            </div>`;
        }

        // 物品详情弹窗
        function showItemDetail(item, event) {
            const popup = document.getElementById('item-detail-popup');
            document.getElementById('item-detail-icon').src = getItemIconUrl(item.id);
            document.getElementById('item-detail-icon').style.display = '';
            document.getElementById('item-detail-name').textContent = item.name || getItemName(item.id || 'unknown');
            document.getElementById('item-detail-id').textContent = item.id;

            // 数量 & 耐久
            let statsHtml = '';
            if (item.count > 1) statsHtml += `<div>数量: <b>${item.count}</b></div>`;
            if (item.maxDamage > 0) {
                const pct = Math.round((1 - item.damage / item.maxDamage) * 100);
                const dmgColor = pct > 60 ? '#2ecc71' : pct > 20 ? '#f39c12' : '#e74c3c';
                statsHtml += `<div>耐久: <span style="color:${dmgColor}">${item.maxDamage - item.damage} / ${item.maxDamage}</span> (${pct}%)</div>`;
            }
            if (item.slot !== undefined) statsHtml += `<div>格子: ${item.slot}</div>`;
            document.getElementById('item-detail-stats').innerHTML = statsHtml || '';

            // 附魔
            let enchHtml = '';
            if (item.enchantments?.length) {
                enchHtml = '<div style="font-size:0.7rem;opacity:0.6;margin-bottom:0.25rem;">附魔:</div>';
                enchHtml += item.enchantments.map(e => {
                    const name = getEnchantName(e.id);
                    const lvl = e.lvl > 1 ? ` ${toRoman(e.lvl)}` : '';
                    return `<div style="color:#8e44ad;font-size:0.75rem;padding-left:0.25rem;">${escapeHtml(name)}${lvl}</div>`;
                }).join('');
            }
            document.getElementById('item-detail-enchants').innerHTML = enchHtml;

            // Lore
            let loreHtml = '';
            if (item.lore?.length) {
                loreHtml = item.lore.filter(l => l).map(l => `<div>${escapeHtml(l)}</div>`).join('');
            }
            document.getElementById('item-detail-lore').innerHTML = loreHtml;

            // 耐久条
            let duraHtml = '';
            if (item.maxDamage > 0) {
                const pct = Math.round((1 - item.damage / item.maxDamage) * 100);
                const dmgColor = pct > 60 ? '#2ecc71' : pct > 20 ? '#f39c12' : '#e74c3c';
                duraHtml = `<div style="height:4px;background:rgba(255,255,255,0.1);border-radius:2px;overflow:hidden;"><div style="height:100%;background:${dmgColor};width:${pct}%;border-radius:2px;"></div></div>`;
            }
            document.getElementById('item-detail-durability').innerHTML = duraHtml;

            // 定位弹窗
            const rect = event.target.closest('.inv-slot').getBoundingClientRect();
            let left = rect.right + 8;
            let top = rect.top;
            if (left + 260 > window.innerWidth) left = rect.left - 268;
            if (top + 300 > window.innerHeight) top = window.innerHeight - 310;
            if (top < 0) top = 8;
            left = Math.max(8, Math.min(left, window.innerWidth - 268));
            popup.style.left = left + 'px';
            popup.style.top = top + 'px';
            popup.style.display = '';
        }

        function hideItemDetail() {
            document.getElementById('item-detail-popup').style.display = 'none';
        }

        function toRoman(num) {
            const r = ['','I','II','III','IV','V','VI','VII','VIII','IX','X',
                'XI','XII','XIII','XIV','XV','XVI','XVII','XVIII','XIX','XX',
                'XXI','XXII','XXIII','XXIV','XXV','XXVI','XXVII','XXVIII','XXIX','XXX',
                'XXXI','XXXII','XXXIII','XXXIV','XXXV','XXXVI','XXXVII','XXXVIII','XXXIX','XL',
                'XLI','XLII','XLIII','XLIV','XLV','XLVI','XLVII','XLVIII','XLIX','L',
                'LI','LII','LIII','LIV','LV','LVI','LVII','LVIII','LIX','LX',
                'LXI','LXII','LXIII','LXIV','LXV','LXVI','LXVII','LXVIII','LXIX','LXX',
                'LXXI','LXXII','LXXIII','LXXIV','LXXV','LXXVI','LXXVII','LXXVIII','LXXIX','LXXX',
                'LXXXI','LXXXII','LXXXIII','LXXXIV','LXXXV','LXXXVI','LXXXVII','LXXXVIII','LXXXIX','XC',
                'XCI','XCII','XCIII','XCIV','XCV','XCVI','XCVII','XCVIII','XCIX','C',
                'CI','CII','CIII','CIV','CV','CVI','CVII','CVIII','CIX','CX',
                'CXI','CXII','CXIII','CXIV','CXV','CXVI','CXVII','CXVIII','CXIX','CXX',
                'CXXI','CXXII','CXXIII','CXXIV','CXXV','CXXVI','CXXVII','CXXVIII','CXXIX','CXXX',
                'CXXXI','CXXXII','CXXXIII','CXXXIV','CXXXV','CXXXVI','CXXXVII','CXXXVIII','CXXXIX','CXL',
                'CXLI','CXLII','CXLIII','CXLIV','CXLV','CXLVI','CXLVII','CXLVIII','CXLIX','CL',
                'CLI','CLII','CLIII','CLIV','CLV','CLVI','CLVII','CLVIII','CLIX','CLX',
                'CLXI','CLXII','CLXIII','CLXIV','CLXV','CLXVI','CLXVII','CLXVIII','CLXIX','CLXX',
                'CLXXI','CLXXII','CLXXIII','CLXXIV','CLXXV','CLXXVI','CLXXVII','CLXXVIII','CLXXIX','CLXXX',
                'CLXXXI','CLXXXII','CLXXXIII','CLXXXIV','CLXXXV','CLXXXVI','CLXXXVII','CLXXXVIII','CLXXXIX','CXC',
                'CXCI','CXCII','CXCIII','CXCIV','CXCV','CXCVI','CXCVII','CXCVIII','CXCIX','CC',
                'CCI','CCII','CCIII','CCIV','CCV','CCVI','CCVII','CCVIII','CCIX','CCX',
                'CCXI','CCXII','CCXIII','CCXIV','CCXV','CCXVI','CCXVII','CCXVIII','CCXIX','CCXX',
                'CCXXI','CCXXII','CCXXIII','CCXXIV','CCXXV','CCXXVI','CCXXVII','CCXXVIII','CCXXIX','CCXXX',
                'CCXXXI','CCXXXII','CCXXXIII','CCXXXIV','CCXXXV','CCXXXVI','CCXXXVII','CCXXXVIII','CCXXXIX','CCXL',
                'CCXLI','CCXLII','CCXLIII','CCXLIV','CCXLV','CCXLVI','CCXLVII','CCXLVIII','CCXLIX','CCL',
                'CCLI','CCLII','CCLIII','CCLIV','CCLV'];
            return r[num] || num;
        }

        // 物品点击事件：用事件委托
        document.addEventListener('click', function(e) {
            const slot = e.target.closest('.inv-slot');
            if (!slot) { hideItemDetail(); return; }
            const itemData = slot.dataset.item;
            if (!itemData) { hideItemDetail(); return; }
            try {
                const item = JSON.parse(decodeURIComponent(itemData));
                showItemDetail(item, e);
            } catch { hideItemDetail(); }
        });

        async function openInventory(gameUsername) {
            await loadItemNames();
            showOverlay();
            const panel = document.getElementById('inventory-panel');
            panel.style.display = '';
            document.getElementById('inv-player-name').textContent = gameUsername;
            document.getElementById('inv-loading').style.display = '';
            document.getElementById('inv-content').style.display = 'none';
            document.getElementById('inv-error').style.display = 'none';

            try {
                const data = await getInventory(gameUsername);

                // 状态栏
                const statsEl = document.getElementById('inv-stats');
                const fullHearts = Math.floor(data.health / 2);
                const halfHeart = data.health % 2 !== 0;
                const emptyHearts = 10 - fullHearts - (halfHeart ? 1 : 0);
                const hearts = '<span style="color:#e74c3c;">' + '♥'.repeat(fullHearts) + (halfHeart ? '♡' : '') + '</span>' + '<span style="opacity:0.3;">' + '♡'.repeat(Math.max(0, emptyHearts)) + '</span>';
                const foods = '🍗'.repeat(Math.floor(data.foodLevel / 2));
                statsEl.innerHTML =
                    `<span style="font-size:0.75rem;">${hearts} ${data.health}</span>` +
                    `<span style="font-size:0.75rem;color:#f39c12;">${foods} ${data.foodLevel}</span>` +
                    `<span style="font-size:0.75rem;color:#2ecc71;">✦ ${data.xpLevel}级 (${data.xpProgress}%)</span>` +
                    `<span style="font-size:0.75rem;opacity:0.6;">${data.itemCount} 物品</span>`;

                // 装备栏 / 副手已移除（按用户要求只保留背包和快捷栏）

                // 主背包 (9-35, 3行)
                const mainSlots = [];
                for (let i = 0; i < 27; i++) mainSlots.push(renderItem(data.main[i]));
                document.getElementById('inv-main').innerHTML = mainSlots.join('');

                // 快捷栏 (0-8)
                const hotbarSlots = [];
                for (let i = 0; i < 9; i++) hotbarSlots.push(renderItem(data.hotbar[i]));
                document.getElementById('inv-hotbar').innerHTML = hotbarSlots.join('');

                document.getElementById('inv-loading').style.display = 'none';
                document.getElementById('inv-content').style.display = '';
            } catch (err) {
                document.getElementById('inv-loading').style.display = 'none';
                document.getElementById('inv-error').style.display = '';
                document.getElementById('inv-error').textContent = err.message || '加载失败';
            }
        }

        document.getElementById('close-inventory-btn').addEventListener('click', closeAllModals);

        // ===== MC 游戏账号面板（内嵌在个人中心） =====
        let mcBindings = [];
        let mcCurrentPlayer = null;

        async function loadMcAccount() {
            await refreshMcBindings();
            if (mcCurrentPlayer) await loadMcInventory(mcCurrentPlayer);
        }

        // 刷新绑定列表和下拉框
        async function refreshMcBindings() {
            try {
                const data = await getGameBindings();
                mcBindings = data.bindings || [];
            } catch {
                mcBindings = [];
            }
            renderMcSelect();
            updateMcEmptyMask();
        }

        function renderMcSelect() {
            const select = document.getElementById('mc-player-select');
            const delBtn = document.getElementById('mc-del-btn');

            select.innerHTML = '';

            if (mcBindings.length === 0) {
                // 无绑定：显示提示
                const opt = document.createElement('option');
                opt.value = '';
                opt.textContent = '请选择账号';
                opt.disabled = true;
                select.appendChild(opt);
            } else if (mcBindings.length === 1) {
                // 只有一个：直接选中，不需要占位 option
                const b = mcBindings[0];
                const opt = document.createElement('option');
                opt.value = b.game_username;
                opt.textContent = b.game_username;
                opt.selected = true;
                select.appendChild(opt);
                mcCurrentPlayer = b.game_username;
            } else {
                // 多个：显示"请选择账号"占位
                const placeholder = document.createElement('option');
                placeholder.value = '';
                placeholder.textContent = '请选择账号';
                placeholder.disabled = true;
                select.appendChild(placeholder);

                mcBindings.forEach(b => {
                    const opt = document.createElement('option');
                    opt.value = b.game_username;
                    opt.textContent = b.game_username;
                    if (b.game_username === mcCurrentPlayer) opt.selected = true;
                    select.appendChild(opt);
                });
            }

            delBtn.style.display = mcCurrentPlayer ? '' : 'none';
        }

        function updateMcEmptyMask() {
            const tip = document.getElementById('mc-empty-tip');
            const card = document.getElementById('mc-inv-card');

            if (mcBindings.length === 0) {
                tip.style.display = '';
                card.style.display = 'none';
                document.getElementById('mc-del-btn').style.display = 'none';
                mcCurrentPlayer = null;
            } else {
                tip.style.display = 'none';
                if (mcCurrentPlayer) {
                    card.style.display = '';
                }
            }
        }

        // 下拉框选择
        document.getElementById('mc-player-select').addEventListener('change', function() {
            const name = this.value;
            if (name) {
                selectMcPlayer(name);
            } else {
                mcCurrentPlayer = null;
                document.getElementById('mc-inv-card').style.display = 'none';
                const mask = document.getElementById('mc-empty-tip');
                if (mask) mask.style.display = 'none';
                document.getElementById('mc-del-btn').style.display = 'none';
            }
        });

        // 加号按钮 → 展开绑定表单
        document.getElementById('mc-add-btn').addEventListener('click', () => {
            document.getElementById('mc-bind-form').style.display = '';
            document.getElementById('mc-bind-username').value = '';
            document.getElementById('mc-bind-error').style.display = 'none';
            document.getElementById('mc-verify-panel').style.display = 'none';
            document.getElementById('mc-top-success').style.display = 'none';
            document.getElementById('mc-bind-username').focus();
        });

        // 取消绑定表单
        document.getElementById('mc-bind-cancel').addEventListener('click', () => {
            document.getElementById('mc-bind-form').style.display = 'none';
            document.getElementById('mc-verify-panel').style.display = 'none';
        });

        // 删除按钮 → 解绑当前选中账号
        document.getElementById('mc-del-btn').addEventListener('click', async () => {
            if (!mcCurrentPlayer) return;
            if (!await showConfirm('解绑确认', `确定解绑 Minecraft 账号 ${mcCurrentPlayer}？`, true)) return;
            try {
                await unbindGameAccount(mcCurrentPlayer);
                showToast('已解绑 ' + mcCurrentPlayer);
                mcCurrentPlayer = null;
                document.getElementById('mc-inv-card').style.display = 'none';
                await refreshMcBindings();
            } catch (err) {
                showToast(err.message, { type: 'error' });
            }
        });

        async function selectMcPlayer(name) {
            mcCurrentPlayer = name;
            renderMcSelect();
            document.getElementById('mc-inv-card').style.display = '';
            document.getElementById('mc-empty-tip').style.display = 'none';
            document.getElementById('mc-del-btn').style.display = '';
            await loadMcInventory(name);
        }

        async function loadMcInventory(gameUsername) {
            await loadItemNames();
            const statsEl = document.getElementById('mc-inv-stats');
            statsEl.innerHTML = '<span style="opacity:0.5;font-size:0.8rem;">加载中...</span>';
            try {
                const data = await getInventory(gameUsername);
                console.log('[MC面板] API返回:', { health: data.health, food: data.foodLevel, armor: data.armor, offhand: data.offhand });

                const fullHearts = Math.floor(data.health / 2);
                const halfHeart = data.health % 2 !== 0;
                const emptyHearts = 10 - fullHearts - (halfHeart ? 1 : 0);
                const hearts = '<span style="color:#e74c3c;">' + '♥'.repeat(fullHearts) + (halfHeart ? '♡' : '') + '</span>' + '<span style="opacity:0.3;">' + '♡'.repeat(Math.max(0, emptyHearts)) + '</span>';
                const foods = '🍗'.repeat(Math.floor(data.foodLevel / 2));
                statsEl.innerHTML =
                    `<span style="font-size:0.75rem;">${hearts} ${data.health.toFixed(0)}</span>` +
                    `<span style="font-size:0.75rem;color:#f39c12;">${foods} ${data.foodLevel}</span>` +
                    `<span style="font-size:0.75rem;color:#2ecc71;">✦ ${data.xpLevel}级</span>` +
                    `<span style="font-size:0.75rem;opacity:0.6;">${data.itemCount} 物品</span>`;

                // 护甲 + 副手显示块已移除（按要求只显示背包与快捷栏）
                // const armorArr = Array.isArray(data.armor) ? data.armor : [];
                // const offhandArr = Array.isArray(data.offhand) ? data.offhand : [];

                // 主背包（填充 27 格）
                const mainArr = Array.isArray(data.main) ? data.main : [];
                const mainSlots = [];
                for (let i = 0; i < 27; i++) mainSlots.push(renderItem(mainArr[i]));
                document.getElementById('mc-inv-main').innerHTML = mainSlots.join('');

                // 快捷栏（填充 9 格）
                const hotbarArr = Array.isArray(data.hotbar) ? data.hotbar : [];
                const hotbarSlots = [];
                for (let i = 0; i < 9; i++) hotbarSlots.push(renderItem(hotbarArr[i]));
                document.getElementById('mc-inv-hotbar').innerHTML = hotbarSlots.join('');

            } catch (err) {
                statsEl.innerHTML = '<span style="color:#e74c3c;font-size:0.8rem;">加载失败: ' + escapeHtml(err.message || '未知错误') + '</span>';
                document.getElementById('mc-inv-main').innerHTML = '';
                document.getElementById('mc-inv-hotbar').innerHTML = '';
            }
        }

        // 绑定 → 获取验证码
        document.getElementById('mc-bind-btn').addEventListener('click', async () => {
            const username = document.getElementById('mc-bind-username').value.trim();
            const errEl = document.getElementById('mc-bind-error');
            errEl.style.display = 'none';

            if (!username || username.length < 2 || username.length > 16) {
                errEl.textContent = '请输入有效的 Minecraft 用户名（2-16字符）';
                errEl.style.display = '';
                return;
            }

            try {
                const result = await generateVerifyCode(username);
                if (result && result.code) {
                    document.getElementById('mc-verify-panel').style.display = '';
                    document.getElementById('mc-verify-code').textContent = '/gcbind ' + result.code;
                    document.getElementById('mc-verify-error').textContent = '';
                    document.getElementById('mc-verify-panel').dataset.username = username;
                    document.getElementById('mc-verify-panel').dataset.expires = Date.now() + 300000;
                }
            } catch (err) {
                errEl.textContent = err.message || '生成验证码失败';
                errEl.style.display = '';
            }
        });

        // 复制验证命令
        document.getElementById('mc-copy-code-btn').addEventListener('click', async () => {
            const code = document.getElementById('mc-verify-code').textContent.trim();
            if (!code) return;
            const btn = document.getElementById('mc-copy-code-btn');
            const copyIcon = btn.querySelector('.mc-copy-icon');
            const checkIcon = btn.querySelector('.mc-check-icon');
            try {
                if (navigator.clipboard && window.isSecureContext) {
                    await navigator.clipboard.writeText(code);
                } else {
                    const ta = document.createElement('textarea');
                    ta.value = code;
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    document.body.removeChild(ta);
                }
                btn.classList.add('copied');
                if (copyIcon) copyIcon.style.display = 'none';
                if (checkIcon) checkIcon.style.display = '';
                showToast('已复制到剪贴板');
                setTimeout(() => {
                    btn.classList.remove('copied');
                    if (copyIcon) copyIcon.style.display = '';
                    if (checkIcon) checkIcon.style.display = 'none';
                }, 1500);
            } catch (err) {
                showToast('复制失败，请手动选择', { type: 'error' });
            }
        });

        // 检查绑定状态
        document.getElementById('mc-check-bind-btn').addEventListener('click', async () => {
            const panel = document.getElementById('mc-verify-panel');
            const username = panel.dataset.username;
            const errEl = document.getElementById('mc-verify-error');

            if (Date.now() > parseInt(panel.dataset.expires || 0)) {
                errEl.textContent = '验证码已过期，请重新获取';
                return;
            }

            try {
                const data = await getGameBindings();
                const bindings = data.bindings || [];
                const found = bindings.find(b => b.game_username.toLowerCase() === username.toLowerCase());
                if (found) {
                    // 绑定成功，关闭弹层并刷新
                    document.getElementById('mc-bind-form').style.display = 'none';
                    document.getElementById('mc-verify-panel').style.display = 'none';
                    document.getElementById('mc-top-success').textContent = '绑定成功: ' + username;
                    document.getElementById('mc-top-success').style.display = '';
                    document.getElementById('mc-bind-username').value = '';
                    await refreshMcBindings();
                    selectMcPlayer(username);
                } else {
                    errEl.textContent = '尚未检测到绑定，请在游戏中输入指令后重试';
                }
            } catch (err) {
                errEl.textContent = err.message || '检查失败';
            }
        });


        // ===== 2FA =====
        async function load2FAStatus() {
            const statusArea = document.getElementById('2fa-status-area');
            const setupArea = document.getElementById('2fa-setup-area');
            const disableArea = document.getElementById('2fa-disable-area');
            if (currentUser?.totp_enabled) {
                statusArea.innerHTML = '<p style="color:#2ecc71;font-size:0.9rem;"><i class="fas fa-check-circle"></i> 两步验证已启用 — 登录时需要输入身份验证器动态码</p>';
                setupArea.style.display = 'none';
                disableArea.style.display = '';
            } else {
                statusArea.innerHTML = '<p style="font-size:0.9rem;opacity:0.7;">两步验证未启用</p><button class="auth-btn secondary" id="setup-2fa-btn" style="width:100%;">设置两步验证</button>';
                setupArea.style.display = 'none';
                disableArea.style.display = 'none';
                document.getElementById('setup-2fa-btn')?.addEventListener('click', async () => {
                    try {
                        const d = await setup2FA();
                        document.getElementById('totp-qrcode').innerHTML = `<img src="${d.qrcode}" alt="二维码"><div class="totp-manual">手动密钥: ${d.manualKey}</div>`;
                        setupArea.style.display = '';
                    } catch (err) { statusArea.innerHTML += `<p style="color:#e74c3c;">${escapeHtml(err.message)}</p>`; }
                });
            }
        }
        document.getElementById('2fa-enable-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            document.getElementById('2fa-setup-error').textContent = '';
            try {
                await enable2FA(document.getElementById('2fa-setup-code').value.trim());
                currentUser.totp_enabled = 1;
                showToast('2FA已启用'); load2FAStatus(); loadOverview();
            } catch (err) { document.getElementById('2fa-setup-error').textContent = err.message; }
        }));
        document.getElementById('2fa-disable-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            document.getElementById('2fa-disable-error').textContent = '';
            try {
                const hashedPwd = await sha256(document.getElementById('2fa-disable-password').value);
                await disable2FA(hashedPwd);
                currentUser.totp_enabled = 0;
                showToast('2FA已禁用'); load2FAStatus(); loadOverview();
            } catch (err) { document.getElementById('2fa-disable-error').textContent = err.message; }
        }));

        // ===== 修改密码 =====
        document.getElementById('change-password-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            const cp = document.getElementById('cp-current').value, np = document.getElementById('cp-new').value, np2 = document.getElementById('cp-new2').value;
            document.getElementById('password-error').textContent = ''; document.getElementById('password-success').textContent = '';
            if (np !== np2) { document.getElementById('password-error').textContent = '两次输入不一致'; return; }
            try {
                const [hc, hn] = await Promise.all([sha256(cp), sha256(np)]);
                await changePassword(hc, hn);
                document.getElementById('password-success').textContent = '密码修改成功，请重新登录...';
                setTimeout(() => { window.location.href = '/login.html'; }, 1500);
            } catch (err) { document.getElementById('password-error').textContent = err.message; }
        }));

        // ===== 换绑邮箱 =====
        document.getElementById('change-email-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            const newEmail = document.getElementById('ce-new-email').value.trim();
            const password = document.getElementById('ce-password').value;
            const errEl = document.getElementById('email-change-error');
            const sucEl = document.getElementById('email-change-success');
            errEl.textContent = ''; sucEl.textContent = '';
            try {
                const hashedPwd = await sha256(password);
                const result = await changeEmail(newEmail, hashedPwd);
                sucEl.textContent = result.message;
                currentUser.email = newEmail;
                currentUser.email_verified = 0;
                updateSidebar(currentUser);
                loadOverview();
                if (document.getElementById('page-profile').style.display !== 'none') loadProfileInfo();
            } catch (err) { errEl.textContent = err.message; }
        }));

        // ===== 注销 =====
        document.getElementById('delete-account-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            if (!await showConfirm('注销账号', '确定永久注销账号吗？不可撤销！', true)) return;
            try {
                const hashedPwd = await sha256(document.getElementById('delete-password').value);
                await deleteAccount(hashedPwd);
                showToast('账号已注销'); setTimeout(() => { window.location.href = '/'; }, 800);
            } catch (err) { document.getElementById('delete-error').textContent = err.message; }
        }));

        // ===== 折叠面板 =====
        document.querySelectorAll('.collapse-header').forEach(h => {
            h.addEventListener('click', () => { h.classList.toggle('open'); h.nextElementSibling.classList.toggle('hidden'); });
        });

        // ===== 会话管理 =====
        async function loadSessions() {
            const el = document.getElementById('sessions-list');
            try {
                const data = await getSessions();
                if (!data.sessions.length) { el.innerHTML = '<p style="text-align:center;opacity:0.5;padding:2rem;">无活跃会话</p>'; return; }
                el.innerHTML = data.sessions.map((s, i) => {
                    const isCurrent = s.isCurrent === true;
                    let device = '其他设备';
                    const ua = s.userAgent || '';
                    // iOS reports a Mac-like UA, so identify it before macOS.
                    if (ua.includes('iPhone') || ua.includes('iPad')) device = 'iOS';
                    else if (ua.includes('Windows')) device = 'Windows';
                    else if (ua.includes('Mac')) device = 'Mac';
                    else if (ua.includes('Android')) device = 'Android';
                    return `<div class="session-item">
                        <div class="session-info">
                            <div class="session-name"><i class="fas fa-${device === 'iOS' || device === 'Android' ? 'mobile-alt' : 'desktop'}"></i> ${device} ${isCurrent ? '<span class="session-current">当前</span>' : ''}</div>
                            <div class="session-detail">IP: ${escapeHtml(s.ipAddress || '-')} | ${escapeHtml(s.createdAt || '-')}</div>
                        </div>
                        ${!isCurrent ? `<button class="auth-btn secondary" onclick="window.revokeSession(${s.id})" style="font-size:0.75rem;padding:0.4rem 0.75rem;">断开</button>` : ''}
                    </div>`;
                }).join('');
            } catch (err) { el.innerHTML = '<p style="color:#e74c3c;">加载失败: ' + escapeHtml(err.message) + '</p>'; }
        }
        document.getElementById('refresh-sessions-btn').addEventListener('click', loadSessions);
        window.revokeSession = async function(id) {
            if (!await showConfirm('断开会话', '确定断开此会话？')) return;
            try { await revokeSession(id); loadSessions(); loadOverview(); }
            catch (err) { showToast(err.message, { type: 'error' }); }
        };

        // ===== 登录历史 & 活动日志：服务端每页 20 条 =====
        const logPages = {login:1,activity:1};
        const logGenerations = {login:0,activity:0};
        async function loadLog(kind,page=1) {
            const tbody=document.getElementById(kind==='login'?'login-log-tbody':'activity-log-tbody');
            const pager=document.querySelector('[data-pager="'+(kind==='login'?'login-logs':'activity-logs')+'"]');
            const generation=++logGenerations[kind];
            tbody.innerHTML='<tr><td colspan="3" class="log-empty">加载中…</td></tr>';
            pager.querySelectorAll('button').forEach(button=>button.disabled=true);
            try {
                const data=await (kind==='login'?getLoginHistory(page):getActivityLog(page));
                if(generation!==logGenerations[kind])return;
                logPages[kind]=data.page;
                delete pager.dataset.retryPage;
                pager.querySelector('[data-direction="next"]').textContent='下一页';
                tbody.innerHTML=data.logs.length?data.logs.map(l=>kind==='login'
                    ? '<tr><td>'+escapeHtml(l.created_at)+'</td><td>'+escapeHtml(l.ip_address||'—')+'</td><td class="'+(l.success?'log-success':'log-fail')+'">'+(l.success?'成功':'失败')+' '+escapeHtml(l.detail||'')+'</td></tr>'
                    : '<tr><td>'+escapeHtml(l.created_at)+'</td><td>'+escapeHtml(l.action)+'</td><td>'+escapeHtml(l.detail||'—')+'</td></tr>').join(''):'<tr><td colspan="3" class="log-empty">暂无记录</td></tr>';
                pager.querySelector('span').textContent=data.page+' / '+data.pages+' · 共 '+data.total+' 条 · 每页 20 条';
                pager.querySelector('[data-direction="prev"]').disabled=data.page<=1;
                pager.querySelector('[data-direction="next"]').disabled=data.page>=data.pages;
            } catch(error) {
                if(generation!==logGenerations[kind])return;
                pager.dataset.retryPage=String(page);
                pager.querySelector('[data-direction="next"]').textContent='重试';
                tbody.innerHTML='<tr><td colspan="3" class="log-empty">'+escapeHtml(error.message)+'</td></tr>';
                pager.querySelector('span').textContent='加载失败，请重试';
                pager.querySelector('[data-direction="next"]').disabled=false;
            }
        }
        function loadLoginHistory(page=1){return loadLog('login',page);}
        function loadActivityLog(page=1){return loadLog('activity',page);}
        for(const kind of ['login','activity']){
            const name=kind==='login'?'login-logs':'activity-logs';
            document.querySelector('[data-pager="'+name+'"]').addEventListener('click',event=>{
                const button=event.target.closest('[data-direction]');if(!button||button.disabled)return;
                const target=event.currentTarget.dataset.retryPage;
                loadLog(kind,target?Number(target):Math.max(1,logPages[kind]+(button.dataset.direction==='next'?1:-1)));
            });
        }

        // ===== 管理员 =====
        function roleLabel(role) { return role === 'admin' ? '<span style="color:#e67e22;font-weight:600;">管理员</span>' : '<span>普通用户</span>'; }
        async function loadAdminUsers() {
            const el = document.getElementById('admin-users-list');
            const errEl = document.getElementById('admin-error');
            errEl.textContent = '';
            try {
                const data = await adminFetchUsers();
                if (!data.users.length) { el.innerHTML = '<p style="text-align:center;padding:1rem;opacity:0.5;">暂无用户</p>'; return; }
                el.innerHTML = data.users.map(u => {
                    const isBanned = u.status === 'banned';
                    const banBtn = isBanned
                        ? `<button class="auth-btn secondary adm-action" data-action="unban" data-id="${u.id}" style="font-size:0.7rem;padding:0.25rem 0.5rem;color:#2ecc71;">解封</button>`
                        : `<button class="auth-btn secondary adm-action" data-action="ban" data-id="${u.id}" style="font-size:0.7rem;padding:0.25rem 0.5rem;color:#e67e22;">封禁</button>`;
                    const evBtn = u.email_verified
                        ? '' // 已验证：不显示按钮
                        : `<button class="auth-btn secondary adm-action" data-action="verify" data-id="${u.id}" style="font-size:0.7rem;padding:0.25rem 0.5rem;color:#2ecc71;">标记邮箱已验证</button>`;
                    const twofaBtn = u.totp_enabled
                        ? `<button class="auth-btn secondary adm-action" data-action="rm2fa" data-id="${u.id}" style="font-size:0.7rem;padding:0.25rem 0.5rem;color:#e67e22;">移除 2FA</button>`
                        : '';
                    return `<div class="admin-user-card" style="${isBanned ? 'background:rgba(231,76,60,0.05);' : ''}">
                        <div class="admin-user-header">
                            <span class="admin-user-id">#${u.id}</span><strong>${escapeHtml(u.username)}</strong>
                            ${u.nickname ? '<span style="opacity:0.6;">(' + escapeHtml(u.nickname) + ')</span>' : ''}
                            <span class="admin-user-role">${roleLabel(u.role)}</span>${statusBadge(u.status)}
                            ${u.totp_enabled ? '<span style="font-size:0.7rem;color:#3498db;">2FA</span>' : ''}
                            ${u.email_verified ? '<span style="font-size:0.7rem;color:#2ecc71;">邮箱✓</span>' : '<span style="font-size:0.7rem;color:#e67e22;">邮箱✗</span>'}
                            ${isBanned && u.ban_reason ? '<span style="font-size:0.7rem;opacity:0.6;margin-left:auto;">' + escapeHtml(u.ban_reason) + '</span>' : ''}
                        </div>
                        <div class="admin-user-meta"><span>${escapeHtml(u.email)}</span><span>${u.created_at}</span></div>
                        <div class="admin-user-actions">
                            <button class="auth-btn secondary adm-action" data-action="role" data-id="${u.id}" data-role="${u.role}" style="font-size:0.7rem;padding:0.25rem 0.5rem;">切换角色</button>
                            ${banBtn}
                            <button class="auth-btn secondary adm-action" data-action="setpwd" data-id="${u.id}" data-name="${escapeHtml(u.username)}" style="font-size:0.7rem;padding:0.25rem 0.5rem;">修改密码</button>
                            ${evBtn}
                            ${twofaBtn}
                            <button class="auth-btn secondary adm-action" data-action="unlock" data-id="${u.id}" style="font-size:0.7rem;padding:0.25rem 0.5rem;">解锁</button>
                            <button class="auth-btn secondary adm-action" data-action="inventory" data-id="${u.id}" data-name="${escapeHtml(u.username)}" style="font-size:0.7rem;padding:0.25rem 0.5rem;color:#3498db;">查看背包</button>
                            <button class="auth-btn secondary adm-action" data-action="delete" data-id="${u.id}" style="font-size:0.7rem;padding:0.25rem 0.5rem;color:#e74c3c;">删除</button>
                        </div>
                    </div>`;
                }).join('');
            } catch (err) { errEl.textContent = err.message; }
        }

        function escapeHtml(str) {
            return String(str ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
        }

        function showAdminMsg(type, msg) {
            const el = document.getElementById('admin-' + type);
            if (el) { el.textContent = msg; setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, 5000); }
        }

        // 事件委托：处理所有管理员按钮点击
        document.getElementById('admin-users-list').addEventListener('click', async (e) => {
            const btn = e.target.closest('.adm-action');
            if (!btn) return;
            const action = btn.dataset.action;
            const id = parseInt(btn.dataset.id);

            btn.disabled = true;
            const origText = btn.textContent;
            btn.textContent = '...';
            try {
                switch (action) {
                    case 'role': {
                        const cr = btn.dataset.role;
                        const nr = cr === 'admin' ? 'user' : 'admin';
                        if (!await showConfirm('切换角色', `将用户 #${id} 改为 ${nr === 'admin' ? '管理员' : '普通用户'}？`)) break;
                        const d = await adminChangeRole(id, nr);
                        showAdminMsg('success', d.message);
                        loadAdminUsers();
                        return;
                    }
                    case 'ban': {
                        const reason = await showPrompt('封禁用户', '请输入封禁原因（可选）：', '违规行为');
                        if (reason === null) break;
                        const d = await adminBanUser(id, reason);
                        showAdminMsg('success', d.message);
                        loadAdminUsers();
                        return;
                    }
                    case 'unban': {
                        if (!await showConfirm('解封确认', '确定解封该用户？')) break;
                        const d = await adminUnbanUser(id);
                        showAdminMsg('success', d.message);
                        loadAdminUsers();
                        return;
                    }
                    case 'resetpwd': {
                        if (!await showConfirm('重置密码', '确定重置该用户密码？')) break;
                        const d = await adminResetPassword(id);
                        showAdminMsg('success', '新密码: ' + d.newPassword);
                        try { await navigator.clipboard.writeText(d.newPassword); showAdminMsg('success', '已复制到剪贴板'); } catch {}
                        return;
                    }
                    case 'unlock': {
                        const d = await adminUnlockUser(id);
                        showAdminMsg('success', d.message);
                        loadAdminUsers();
                        return;
                    }
                    case 'inventory': {
                        // 管理员查看指定用户的背包：先获取该用户的所有绑定账号
                        const targetName = btn.dataset.name || ('#' + id);
                        const bindingsResp = await adminGetUserInventoryBindings(id);
                        const bs = bindingsResp.bindings || [];
                        if (bs.length === 0) {
                            showAdminMsg('error', `用户 ${targetName} 未绑定任何游戏账号`);
                            return;
                        }
                        if (bs.length === 1) {
                            await openInventory(bs[0].game_username);
                            return;
                        }
                        // 多个账号：弹窗选择
                        const choice = await showPrompt('选择游戏账号', `用户 ${targetName} 绑定了 ${bs.length} 个游戏账号，输入要查看的玩家名：`, bs[0].game_username);
                        if (!choice) return;
                        const target = bs.find(b => b.game_username.toLowerCase() === choice.toLowerCase());
                        if (!target) { showAdminMsg('error', '该账号不在绑定列表中'); return; }
                        await openInventory(target.game_username);
                        return;
                    }
                    case 'setpwd': {
                        openAdminSetPassword(id, btn.dataset.name || '');
                        return;
                    }
                    case 'verify': {
                        if (!await showConfirm('标记邮箱已验证', `将用户 #${id} 邮箱标记为已验证？`)) break;
                        const d = await adminSetEmailVerified(id, true);
                        showAdminMsg('success', d.message);
                        loadAdminUsers();
                        return;
                    }
                    case 'unverify': {
                        if (!await showConfirm('撤销邮箱验证', `将用户 #${id} 邮箱标记为未验证？`)) break;
                        const d = await adminSetEmailVerified(id, false);
                        showAdminMsg('success', d.message);
                        loadAdminUsers();
                        return;
                    }
                    case 'rm2fa': {
                        if (!await showConfirm('移除 2FA', `确认移除用户 #${id} 的两步验证？`, true)) break;
                        const d = await adminDisable2FA(id);
                        showAdminMsg('success', d.message);
                        loadAdminUsers();
                        return;
                    }
                    case 'delete': {
                        if (!await showConfirm('删除用户', '永久删除该用户？此操作不可撤销！', true)) break;
                        const d = await adminDeleteUser(id);
                        showAdminMsg('success', d.message);
                        loadAdminUsers();
                        return;
                    }
                }
            } catch (err) {
                showAdminMsg('error', err.message);
                console.error('admin action', action, id, err);
            } finally {
                btn.disabled = false;
                btn.textContent = origText;
            }
        });

        // ===== 创建用户弹窗 =====
        let aspTargetId = null;
        function openCreateUser() {
            showOverlay();
            document.getElementById('create-user-panel').style.display = '';
            document.getElementById('cu-username').value = '';
            document.getElementById('cu-email').value = '';
            document.getElementById('cu-password').value = '';
            document.getElementById('cu-nickname').value = '';
            document.getElementById('cu-role').value = 'user';
            document.getElementById('cu-email-verified').checked = false;
            document.getElementById('cu-error').textContent = '';
            document.getElementById('cu-success').textContent = '';
        }
        function closeCreateUser() { closeAllModals(); }
        document.getElementById('admin-create-user-btn').addEventListener('click', openCreateUser);
        document.getElementById('cancel-create-user-btn').addEventListener('click', closeCreateUser);
        document.getElementById('admin-refresh-btn').addEventListener('click', () => loadAdminUsers());

        document.getElementById('create-user-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            const errEl = document.getElementById('cu-error');
            const sucEl = document.getElementById('cu-success');
            errEl.textContent = ''; sucEl.textContent = '';
            const rawPassword = document.getElementById('cu-password').value;
            const hashedPassword = await sha256(rawPassword);
            const data = {
                username: document.getElementById('cu-username').value.trim(),
                email: document.getElementById('cu-email').value.trim(),
                password: hashedPassword,
                nickname: document.getElementById('cu-nickname').value.trim(),
                role: document.getElementById('cu-role').value,
                emailVerified: document.getElementById('cu-email-verified').checked,
            };
            try {
                const d = await adminCreateUser(data);
                sucEl.textContent = d.message + ' (#' + d.userId + ')';
                setTimeout(() => {
                    closeCreateUser();
                    loadAdminUsers();
                }, 800);
            } catch (err) {
                errEl.textContent = err.message;
            }
        }));

        // ===== 管理员修改密码弹窗 =====
        function openAdminSetPassword(userId, username) {
            aspTargetId = userId;
            showOverlay();
            document.getElementById('admin-set-password-panel').style.display = '';
            document.getElementById('asp-target').textContent = `用户 #${userId} · ${username}`;
            document.getElementById('asp-password').value = '';
            document.getElementById('asp-error').textContent = '';
        }
        document.getElementById('cancel-asp-btn').addEventListener('click', closeAllModals);
        document.getElementById('admin-set-password-form').addEventListener('submit', protectSubmit(async e => {
            e.preventDefault();
            const rawPassword = document.getElementById('asp-password').value;
            const password = await sha256(rawPassword);
            const errEl = document.getElementById('asp-error');
            errEl.textContent = '';
            if (!aspTargetId) { errEl.textContent = '未指定目标用户'; return; }
            try {
                const d = await adminSetPassword(aspTargetId, password);
                showAdminMsg('success', d.message);
                closeAllModals();
            } catch (err) {
                errEl.textContent = err.message;
            }
        }));

        // ===== 系统设置 =====
        async function loadSettings() {
            const listEl = document.getElementById('settings-list');
            const errEl = document.getElementById('settings-error');
            const sucEl = document.getElementById('settings-success');
            errEl.textContent = ''; sucEl.textContent = '';
            listEl.innerHTML = '<p style="text-align:center;opacity:0.5;">加载中...</p>';
            try {
                const data = await fetchSettings();
                const settings = data.settings;
                const keys = Object.keys(settings);
                if (!keys.length) {
                    listEl.innerHTML = '<p style="text-align:center;opacity:0.5;">暂无设置项</p>';
                    return;
                }
                listEl.innerHTML = keys.map(key => {
                    const s = settings[key];
                    const isSensitive = key.includes('key') || key.includes('secret') || key.includes('password') || key.includes('token');
                    return `<div class="setting-item" style="background:var(--surface-secondary,rgba(255,255,255,0.03));border-radius:0.5rem;padding:1rem;margin-bottom:0.75rem;">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:0.5rem;">
                            <div style="flex:1;min-width:200px;">
                                <div style="font-weight:600;margin-bottom:0.25rem;">${escapeHtml(key)}</div>
                                <div style="font-size:0.78rem;opacity:0.5;margin-bottom:0.5rem;">${escapeHtml(s.description || '')}</div>
                                <div style="font-size:0.7rem;opacity:0.4;">更新于: ${s.updated_at || '-'}</div>
                            </div>
                            <div style="display:flex;align-items:center;gap:0.5rem;">
                                <input type="${isSensitive ? 'password' : 'text'}" id="setting-val-${key}" value="${escapeHtml(s.value || '')}"
                                    style="padding:0.4rem 0.6rem;border:1px solid var(--border-color,rgba(255,255,255,0.1));border-radius:0.35rem;background:var(--surface,rgba(255,255,255,0.05));color:var(--text);font-size:0.85rem;width:200px;"
                                    onkeydown="if(event.key==='Enter')window.saveSetting('${key}')">
                                <button class="auth-btn secondary" style="font-size:0.75rem;padding:0.35rem 0.7rem;" onclick="window.saveSetting('${key}')">保存</button>
                            </div>
                        </div>
                        <div class="form-error" id="setting-error-${key}" style="margin-top:0.3rem;"></div>
                    </div>`;
                }).join('');
            } catch (err) {
                errEl.textContent = err.message;
                listEl.innerHTML = '';
            }
        }

        window.saveSetting = async function(key) {
            const valInput = document.getElementById('setting-val-' + key);
            const errEl = document.getElementById('setting-error-' + key);
            const sucEl = document.getElementById('settings-success');
            const value = valInput ? valInput.value : '';
            errEl.textContent = ''; sucEl.textContent = '';
            try {
                await updateSetting(key, value);
                sucEl.textContent = '设置 ' + key + ' 已保存';
                setTimeout(() => { sucEl.textContent = ''; }, 3000);
                // 刷新更新时间
                loadSettings();
            } catch (err) {
                errEl.textContent = err.message;
            }
        };

document.querySelectorAll('[data-workspace-page]').forEach(link => link.addEventListener('click', event => { event.preventDefault(); switchPage(link.dataset.workspacePage); }));
window.addEventListener('hashchange', () => { if (currentUser.id) switchPage(location.hash.slice(1) || 'overview'); });
document.getElementById('sidebar-avatar').addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openAvatar(); } });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && document.getElementById('overlay').style.display !== 'none') closeAllModals(); });

const community = initCommunity({navigate:switchPage});
