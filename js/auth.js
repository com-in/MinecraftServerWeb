// 账号系统前端模块 - 完整版
import { showToast } from './ui.js';

const API_BASE = '/api/auth';
const ADMIN_BASE = '/api/admin';

// Token
export function getToken() { return localStorage.getItem('ctmc_token'); }
export function setToken(token) { localStorage.setItem('ctmc_token', token); }
export function clearToken() { localStorage.removeItem('ctmc_token'); }

export function getCurrentUser() {
    try {
        const u = localStorage.getItem('ctmc_user');
        return u ? JSON.parse(u) : null;
    } catch { return null; }
}
function setCurrentUser(user) { localStorage.setItem('ctmc_user', JSON.stringify(user)); }
function clearCurrentUser() { localStorage.removeItem('ctmc_user'); }

export function isLoggedIn() { return !!getToken(); }

// 将导航栏「个人中心」替换为当前登录用户的头像；未登录则指向登录页
export function initNavProfile() {
    const navProfile = document.getElementById('nav-profile');
    const link = navProfile && navProfile.querySelector(':scope > a');
    if (!navProfile || !link) return;
    const u = getCurrentUser();
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
    if (u) {
        link.href = 'profile.html';
        link.classList.add('has-avatar');
        const name = esc(u.nickname || u.username || '');
        link.title = name + ' · 个人中心';
        // 鼠标点击后取消焦点，避免点击头像后聚焦外框一直残留
        link.addEventListener('mouseup', () => link.blur());
        if (u.avatar_url) {
            link.innerHTML = `<img class="nav-avatar" alt="头像" src="${esc(u.avatar_url)}">`;
        } else {
            const ch = esc((u.username || '·').charAt(0).toUpperCase());
            link.innerHTML = `<span class="nav-avatar-fallback">${ch}</span>`;
        }
    } else {
        link.href = 'login.html';
    }
}

// ===== CSRF Token（无依赖获取，供 authFetch / 上传使用） =====
let csrfToken = null;
let csrfFetching = null;

// 拉取 CSRF Token：对瞬时失败（限流/网络）做少量重试，避免取不到 Token 触发 403
async function fetchCsrfWithRetry(tries = 3) {
    for (let i = 0; i < tries; i++) {
        try {
            const r = await fetch('/api/csrf-token');
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const d = await r.json();
            if (d && d.csrfToken) return d.csrfToken;
        } catch (e) {
            if (i < tries - 1) await new Promise(res => setTimeout(res, 250));
        }
    }
    return null; // 仍未取得时返回 null，交由上层（authFetch 的 CSRF 重试）处理
}

export async function getCsrfToken() {
    if (csrfToken) return csrfToken;
    if (!csrfFetching) {
        csrfFetching = fetchCsrfWithRetry()
            .finally(() => { csrfFetching = null; });
    }
    csrfToken = await csrfFetching;
    return csrfToken;
}
// 服务器重启/令牌过期后强制刷新（供 403 CSRF 重试调用）
function resetCsrfToken() { csrfToken = null; }

export async function authFetch(url, options = {}) {
    const token = getToken();
    const csrf = /^(GET|HEAD|OPTIONS)$/i.test(options.method || 'GET') ? null : await getCsrfToken();
    const headers = { 'Content-Type': 'application/json', ...options.headers };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        // CSRF 令牌过期（服务器重启后）→ 刷新并重试一次
        if (res.status === 403 && url !== '/api/csrf-token' && (data.error || '').includes('CSRF') && !options.__csrfRetried) {
            resetCsrfToken();
            return authFetch(url, { ...options, __csrfRetried: true });
        }
        // 401/403 → 自动清除登录状态并跳转登录页（防重入：每个 session 只跳一次）
        if (res.status === 401 && token && !url.endsWith('/login') && !url.endsWith('/2fa/verify')) {
            clearToken();
            clearCurrentUser();
            const path = window.location.pathname;
            if (path !== '/login.html' && path !== '/register.html' && !window.__authRedirecting) {
                window.__authRedirecting = true;
                setTimeout(() => { window.location.href = '/login.html'; }, 50);
            }
        }
        const err = new Error(data.error || '请求失败');
        err.data = data;
        err.status = res.status;
        throw err;
    }
    return data;
}

// ===== 用户 API =====

export async function login(username, password, rememberMe = false, altcha = '') {
    const data = await authFetch(`${API_BASE}/login`, {
        method: 'POST',
        body: JSON.stringify({ username, password, rememberMe, altcha })
    });
    if (data.require2FA) return data; // 需要 2FA
    setToken(data.token);
    setCurrentUser(data.user);
    return data;
}

export async function verify2FA(tempToken, code, rememberMe) {
    const data = await authFetch(`${API_BASE}/2fa/verify`, {
        method: 'POST',
        body: JSON.stringify({ tempToken, code, rememberMe })
    });
    setToken(data.token);
    setCurrentUser(data.user);
    return data;
}

export async function register(username, email, password, nickname, altcha = '') {
    return await authFetch(`${API_BASE}/register`, {
        method: 'POST',
        body: JSON.stringify({ username, email, password, nickname, altcha })
    });
}

export function logout() {
    clearToken();
    clearCurrentUser();
    window.location.href = '/login.html';
}

export async function fetchProfile(onOverview) {
    const data = await authFetch(API_BASE+'/me'+(onOverview ? '?overview=1' : ''), { method: 'GET' });
    setCurrentUser(data.user);
    if (onOverview) onOverview(data.overview);
    return data.user;
}

export async function updateProfile(nickname) {
    const data = await authFetch(`${API_BASE}/profile`, {
        method: 'PUT', body: JSON.stringify({ nickname })
    });
    const u = getCurrentUser(); if (u) { u.nickname = nickname; setCurrentUser(u); }
    return data;
}

export async function changePassword(currentPassword, newPassword) {
    const data = await authFetch(`${API_BASE}/password`, {
        method: 'PUT', body: JSON.stringify({ currentPassword, newPassword })
    });
    // 修改密码后需要重新登录
    clearToken(); clearCurrentUser();
    return data;
}

export async function deleteAccount(password) {
    const data = await authFetch(`${API_BASE}/account`, {
        method: 'DELETE', body: JSON.stringify({ password })
    });
    clearToken(); clearCurrentUser();
    return data;
}

// ===== 2FA =====

export async function setup2FA() {
    return await authFetch(`${API_BASE}/2fa/setup`, { method: 'GET' });
}

export async function enable2FA(code) {
    return await authFetch(`${API_BASE}/2fa/enable`, {
        method: 'POST', body: JSON.stringify({ code })
    });
}

export async function disable2FA(password, code) {
    return await authFetch(`${API_BASE}/2fa/disable`, {
        method: 'POST', body: JSON.stringify({ password, code })
    });
}

// ===== 邮箱验证 =====

export async function sendVerification() {
    return await authFetch(`${API_BASE}/send-verification`, { method: 'POST' });
}

export async function verifyEmail(code) {
    return await authFetch(`${API_BASE}/verify-email`, {
        method: 'POST', body: JSON.stringify({ code })
    });
}

// ===== 会话管理 =====

export async function getSessions() {
    return await authFetch(`${API_BASE}/sessions`, { method: 'GET' });
}

export async function revokeSession(sessionId) {
    return await authFetch(`${API_BASE}/sessions/${sessionId}`, { method: 'DELETE' });
}

// ===== 登录历史 & 活动日志 =====

export async function getLoginHistory(page = 1) {
    return await authFetch(`${API_BASE}/login-history?page=${page}`, { method: 'GET' });
}

export async function getActivityLog(page = 1) {
    return await authFetch(`${API_BASE}/activity-log?page=${page}`, { method: 'GET' });
}

// ===== 管理员 API =====

export async function adminFetchUsers() {
    return await authFetch(`${ADMIN_BASE}/users`, { method: 'GET' });
}
export async function adminChangeRole(id, role) {
    return await authFetch(`${ADMIN_BASE}/users/${id}/role`, {
        method: 'PUT', body: JSON.stringify({ role })
    });
}
export async function adminBanUser(id, reason) {
    return await authFetch(`${ADMIN_BASE}/users/${id}/ban`, {
        method: 'PUT', body: JSON.stringify({ reason })
    });
}
export async function adminUnbanUser(id) {
    return await authFetch(`${ADMIN_BASE}/users/${id}/unban`, { method: 'PUT' });
}
export async function adminResetPassword(id) {
    return await authFetch(`${ADMIN_BASE}/users/${id}/reset-password`, { method: 'POST' });
}
export async function adminUnlockUser(id) {
    return await authFetch(`${ADMIN_BASE}/users/${id}/unlock`, { method: 'POST' });
}
export async function adminDeleteUser(id) {
    return await authFetch(`${ADMIN_BASE}/users/${id}`, { method: 'DELETE' });
}
export async function adminCreateUser(data) {
    return await authFetch(`${ADMIN_BASE}/users`, { method: 'POST', body: JSON.stringify(data) });
}
export async function adminSetEmailVerified(id, verified) {
    return await authFetch(`${ADMIN_BASE}/users/${id}/email-verified`, { method: 'PUT', body: JSON.stringify({ verified }) });
}
export async function adminDisable2FA(id) {
    return await authFetch(`${ADMIN_BASE}/users/${id}/disable-2fa`, { method: 'POST' });
}
export async function adminSetPassword(id, password) {
    return await authFetch(`${ADMIN_BASE}/users/${id}/password`, { method: 'PUT', body: JSON.stringify({ password }) });
}
export async function adminGetUserInventoryBindings(id) {
    return await authFetch(`${ADMIN_BASE}/users/${id}/inventory-bindings`, { method: 'GET' });
}

// ===== 游戏账号绑定 =====
const GAME_BASE = '/api/game';

export async function verifyGameAccount(gameUsername, sha256Password) {
    return await authFetch(`${GAME_BASE}/verify`, {
        method: 'POST',
        body: JSON.stringify({ gameUsername, gamePassword: sha256Password }),
    });
}
export async function bindGameAccount(gameUsername) {
    return await authFetch(`${GAME_BASE}/bind`, {
        method: 'POST',
        body: JSON.stringify({ gameUsername }),
    });
}
export async function unbindGameAccount(gameUsername) {
    return await authFetch(`${GAME_BASE}/unbind/${encodeURIComponent(gameUsername)}`, { method: 'DELETE' });
}
export async function getGameBindings() {
    return await authFetch(`${GAME_BASE}/bindings`);
}

export async function generateVerifyCode(gameUsername) {
    return await authFetch(`${GAME_BASE}/verify-code`, {
        method: 'POST',
        body: JSON.stringify({ gameUsername }),
    });
}

// ===== 换绑邮箱 =====
export async function changeEmail(newEmail, password) {
    return await authFetch(`${API_BASE}/email`, {
        method: 'PUT',
        body: JSON.stringify({ newEmail, password }),
    });
}

// ===== 系统设置 =====
const ADMIN_BASE_RAW = '/api/admin';

export async function fetchSettings() {
    return await authFetch(`${ADMIN_BASE_RAW}/settings`);
}

export async function updateSetting(key, value) {
    return await authFetch(`${ADMIN_BASE_RAW}/settings`, {
        method: 'PUT',
        body: JSON.stringify({ key, value }),
    });
}

// ===== 头像上传 =====
const UPLOAD_BASE = '/api/upload';

export async function uploadAvatar(file) {
    const token = getToken();
    const csrf = await getCsrfToken();
    const formData = new FormData();
    formData.append('avatar', file);
    const headers = { 'Authorization': `Bearer ${token}` };
    if (csrf) headers['X-CSRF-Token'] = csrf;
    const res = await fetch(`${UPLOAD_BASE}/avatar`, {
        method: 'POST',
        headers,
        body: formData
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '上传失败');
    return data;
}

export async function deleteAvatar() {
    return await authFetch(`${UPLOAD_BASE}/avatar`, { method: 'DELETE' });
}

// ===== 背包查看 =====
export async function getInventory(gameUsername) {
    return await authFetch(`${API_BASE.replace('/auth', '/inventory')}/${encodeURIComponent(gameUsername)}`);
}
