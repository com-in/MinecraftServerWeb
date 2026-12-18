export { showToast, confirmAction, promptAction, popconfirm } from './feedback.js';

export function initSmoothScroll() {
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', e => {
            const href = anchor.getAttribute('href');
            if (href === '#' || href.length < 2) return;
            const target = document.querySelector(href);
            if (target) {
                e.preventDefault();
                target.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    });
}

export function initScrollReveal() {
    const elements = document.querySelectorAll('.feature-card, .status-card, .download-card');
    if (!elements.length || !('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.style.opacity = '1';
                entry.target.style.transform = 'translateY(0)';
                observer.unobserve(entry.target);
            }
        });
    }, { threshold: 0.1 });
    elements.forEach(el => {
        if (el.getBoundingClientRect().top <= window.innerHeight) return;
        el.style.opacity = '0';
        el.style.transform = 'translateY(20px)';
        el.style.transition = 'opacity 0.6s ease, transform 0.6s ease';
        observer.observe(el);
    });
}

export function initKeyboardNav() {
    const links = Array.from(document.querySelectorAll('.nav-link'));
    if (!links.length) return;
    const nav = document.querySelector('.nav-menu');
    if (!nav) return;
    nav.addEventListener('keydown', e => {
        // 仅在未聚焦于输入控件时触发
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea') return;

        const visibleLinks = links.filter(link => link.getClientRects().length > 0);
        const active = document.activeElement;
        if (!visibleLinks.includes(active)) return;
        const idx = visibleLinks.indexOf(active);
        let next = -1;
        if (e.key === 'ArrowRight') next = (idx + 1) % visibleLinks.length;
        else if (e.key === 'ArrowLeft') next = (idx - 1 + visibleLinks.length) % visibleLinks.length;
        if (next >= 0 && visibleLinks[next]) {
            e.preventDefault();
            visibleLinks[next].focus();
        }
    });
}

export function initErrorHandling() {
    window.addEventListener('error', e => console.error('JS错误:', e.error));
    window.addEventListener('unhandledrejection', e => console.error('Promise拒绝:', e.reason));
}
