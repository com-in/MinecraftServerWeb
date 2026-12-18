import { initDownloadContent } from './website.js';
// 入口模块：按页面调用对应功能
import { initTheme, bindThemeToggle } from './theme.js';
import {
    initSmoothScroll,
    initScrollReveal,
    initKeyboardNav,
    initErrorHandling
} from './ui.js';
import { initCopyButtons } from './copy.js';
import { initServerStatus } from './status.js';
import { isLoggedIn, initNavProfile } from './auth.js';

function initHamburger() {
    const btn = document.getElementById('hamburger-btn');
    if (!btn) return;
    const menu = document.querySelector('.nav-menu');
    if (menu) { menu.id = menu.id || 'primary-navigation'; btn.setAttribute('aria-controls', menu.id); }
    const setOpen = open => {
        document.body.classList.toggle('nav-open', open);
        btn.setAttribute('aria-expanded', String(open));
        btn.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
    };
    setOpen(false);
    btn.addEventListener('click', () => setOpen(!document.body.classList.contains('nav-open')));
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && document.body.classList.contains('nav-open')) { setOpen(false); btn.focus(); }
    });
    document.addEventListener('click', event => {
        if (!event.target.closest('.navbar')) setOpen(false);
    });
    // 点击导航链接后自动关闭菜单
    document.querySelectorAll('.nav-menu .nav-link').forEach(link => {
        link.addEventListener('click', () => {
            setOpen(false);
        });
    });
}

// 根据登录状态更新导航栏
function initAuthNav() {
    const navLogin = document.getElementById('nav-login');
    const navProfile = document.getElementById('nav-profile');

    if (isLoggedIn()) {
        if (navLogin) navLogin.style.display = 'none';
        if (navProfile) { navProfile.style.display = ''; initNavProfile(); }
    } else {
        if (navLogin) navLogin.style.display = '';
        if (navProfile) navProfile.style.display = 'none';
    }
}

function init() {
    initTheme();
    bindThemeToggle();
    initHamburger();
    initAuthNav();

    // 全局交互
    initSmoothScroll();
    initScrollReveal();
    initKeyboardNav();
    initErrorHandling();
    initCopyButtons();

    // 页面特定
    if (window.location.pathname.includes('status.html')) {
        initServerStatus();
    } else if (window.location.pathname.includes('downloads.html')) {
        initDownloadContent();
        initDownloadsPage();
    }
}

// 下载页：哈希校验面板切换
function initDownloadsPage() {
    document.querySelectorAll('[data-toggle="hash-panel"]').forEach(btn => {
        btn.addEventListener('click', () => {
            // 找同一卡片内的 .hash-panel
            const card = btn.closest('.download-card');
            const panel = card?.querySelector('.hash-panel');
            if (!panel) return;
            const isOpen = !panel.hidden;
            panel.hidden = isOpen;
            btn.setAttribute('aria-expanded', String(!isOpen));
        });
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
