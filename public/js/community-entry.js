import { authFetch } from './auth.js';
import { showToast } from './feedback.js';
const $ = (id) => document.getElementById(id);

export function initCommunity({ staff = false, navigate }) {
  let instance;
  function panelStyles() {
    const core = document.querySelector('link[href*="css/community.css"]');
    if (!core) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = new URL('community-panels.css', core.href);
      link.onload = resolve;
      link.onerror = () => {
        link.remove();
        reject(new Error('面板样式加载失败，请重试'));
      };
      core.before(link);
    });
  }
  let updated = 0;
  function badge(id, count) {
    const el = $(id);
    if (el) {
      el.hidden = !count;
      el.textContent = String(count);
    }
  }
  async function summary(snapshot) {
    try {
      const data = snapshot || (await authFetch('/api/community/summary'));
      updated = Date.now();
      if (staff) {
        badge('staff-request-badge', data.queue?.requests || 0);
        badge('staff-ticket-badge', data.queue?.tickets || 0);
        $('staff-community-summary').innerHTML =
          `<button type="button" data-go-community="requests"><span>待审核申请</span><strong>${data.queue?.requests || 0}</strong></button><button type="button" data-go-community="tickets"><span>待处理工单</span><strong>${data.queue?.tickets || 0}</strong></button>`;
      } else {
        badge('player-unread-badge', data.unread);
        $('player-community-summary').innerHTML =
          `<button type="button" data-go-community="requests"><span>处理中申请</span><strong>${data.pending}</strong></button><button type="button" data-go-community="tickets"><span>未结束工单</span><strong>${data.tickets}</strong></button><button type="button" data-go-community="notifications"><span>未读消息</span><strong>${data.unread}</strong></button><button type="button" data-go-community="catalog"><span>收藏的项目</span><strong>${data.favorites}</strong></button>`;
      }
    } catch {
      /* Page-level requests show detailed errors; counters must not interrupt navigation. */
    }
  }

  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-go-community]');
    if (link) navigate(link.dataset.goCommunity);
  });
  window.addEventListener('focus', () => {
    if (Date.now() - updated > 60000) summary();
  });
  return {
    summary,
    async load(section) {
      try {
        instance ??= Promise.all([import('./community.js'), panelStyles()]).then(([m]) =>
          m.initCommunity({ staff, navigate, summary, badge }),
        );
        return (await instance).load(section);
      } catch (error) {
        instance = null;
        showToast(error.message, { type: 'error' });
      }
    },
  };
}
