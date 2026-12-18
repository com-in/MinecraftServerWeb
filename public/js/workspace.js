import { initCopyButtons } from './copy.js';

// Shared navigation, live feedback, and keyboard support for both workspaces.
export function initWorkspace() {
    initCopyButtons();
    const menuButton = document.getElementById('hamburger-btn');
    const menu = document.querySelector('.nav-menu');
    if (menuButton && menu) {
        menu.id = 'workspace-navigation';
        menuButton.setAttribute('aria-controls', menu.id);
        const setOpen = open => {
            document.body.classList.toggle('nav-open', open);
            menuButton.setAttribute('aria-expanded', String(open));
            menuButton.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
        };
        setOpen(false);
        menuButton.addEventListener('click', () => setOpen(!document.body.classList.contains('nav-open')));
        document.addEventListener('click', event => { if (!event.target.closest('.navbar')) setOpen(false); });
        document.addEventListener('keydown', event => { if (event.key === 'Escape') setOpen(false); });
    }
    document.querySelectorAll('.modal-row, .form-group').forEach(row => {
        const label = row.querySelector('label');
        const input = row.querySelector('input[id], select[id], textarea[id]');
        if (label && input && !label.htmlFor) label.htmlFor = input.id;
    });
    document.querySelectorAll('.collapse-header').forEach(header => {
        header.setAttribute('role', 'button');
        header.tabIndex = 0;
        const update = () => header.setAttribute('aria-expanded', String(header.classList.contains('open')));
        update();
        header.addEventListener('click', update);
        header.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); header.click(); }
        });
    });
    const modalSelector = '.modal-mask.show, body > .auth-card[role="dialog"]';
    const profilePanels = document.querySelectorAll('body > .auth-card');
    profilePanels.forEach(panel => {
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-modal', 'true');
        const heading = panel.querySelector('h2, h3');
        if (heading) { heading.id = heading.id || panel.id + '-title'; panel.setAttribute('aria-labelledby', heading.id); }
    });
    document.querySelectorAll('.modal-mask').forEach(mask => {
        const dialog = mask.firstElementChild;
        if (!dialog) return;
        dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
        const heading = dialog.querySelector('h3');
        if (heading) { heading.id = mask.id + '-title'; dialog.setAttribute('aria-labelledby', heading.id); }
    });
    let activeModal = null;
    let returnFocus = null;
    const visible = node => node.getClientRects().length > 0;
    const focusable = node => [...node.querySelectorAll('a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]')].filter(visible);
    const refreshDialog = () => {
        const open = [...document.querySelectorAll(modalSelector)].filter(visible).pop() || null;
        if (open === activeModal) return;
        if (open) {
            if (!activeModal) returnFocus = document.activeElement;
            activeModal = open;
            document.body.classList.add('workspace-modal-open');
            const first = focusable(open)[0];
            if (first) first.focus();
        } else {
            activeModal = null;
            document.body.classList.remove('workspace-modal-open');
            if (returnFocus?.isConnected && visible(returnFocus)) returnFocus.focus();
            returnFocus = null;
        }
    };
    new MutationObserver(refreshDialog).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    document.addEventListener('keydown', event => {
        if (!activeModal) return;
        if (event.key === 'Escape' && activeModal.matches('.modal-mask')) { activeModal.classList.remove('show'); event.preventDefault(); }
        if (event.key !== 'Tab') return;
        const items = focusable(activeModal);
        if (!items.length) { event.preventDefault(); return; }
        const first = items[0], last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    // Keep current-location semantics in sync with dynamically selected sections.
    const markNavigation = () => {
        document.querySelectorAll('.profile-menu a[data-page], .admin-nav-item').forEach(item => {
            if (item.classList.contains('active')) item.setAttribute('aria-current', 'page');
            else item.removeAttribute('aria-current');
        });
    };
    document.querySelectorAll('.profile-menu, .admin-sidebar').forEach(nav => new MutationObserver(markNavigation).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] }));
    markNavigation();
}

// Keep each form single-flight and always release its submit controls.
export function protectSubmit(handler) {
    return async event => {
        event.preventDefault();
        const form = event.currentTarget;
        if (form.dataset.submitting === 'true') return;
        form.dataset.submitting = 'true';
        form.setAttribute('aria-busy', 'true');
        const buttons = [...form.querySelectorAll('button[type="submit"], button:not([type]), input[type="submit"]')].filter(button => !button.disabled);
        buttons.forEach(button => { button.disabled = true; });
        try { await handler(event); }
        finally {
            delete form.dataset.submitting;
            form.removeAttribute('aria-busy');
            buttons.forEach(button => { button.disabled = false; });
        }
    };
}
