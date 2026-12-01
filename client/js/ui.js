/**
 * HelpOn Shared UI Helpers
 * Centralizes safe toasts, feature-flag gating, auth guard, and bottom navigation.
 */
import { getSupabase, getCurrentUser, waitForSession } from './auth.js';

const ALLOWED_TOAST_TYPES = new Set(['info', 'success', 'warning', 'danger', 'primary', 'secondary']);

/**
 * Displays a Bootstrap toast using safe textContent assignment (XSS-safe).
 * @param {string} message
 * @param {string} [type='info']
 * @param {{ duration?: number }} [options]
 */
export function showToast(message, type = 'info', { duration = 4000 } = {}) {
    if (typeof document === 'undefined') return;
    let container = document.querySelector('.toast-container');
    if (!container) {
        container = document.createElement('div');
        container.className = 'toast-container position-fixed bottom-0 start-50 translate-middle-x p-3';
        container.setAttribute('aria-live', 'polite');
        container.setAttribute('aria-atomic', 'true');
        document.body.appendChild(container);
    }

    const safeType = ALLOWED_TOAST_TYPES.has(type) ? type : 'info';
    const id = `t-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const toastEl = document.createElement('div');
    toastEl.id = id;
    toastEl.className = `toast align-items-center text-bg-${safeType} border-0`;
    toastEl.setAttribute('role', 'alert');

    const flexWrap = document.createElement('div');
    flexWrap.className = 'd-flex';
    const body = document.createElement('div');
    body.className = 'toast-body';
    body.textContent = String(message ?? '');
    flexWrap.appendChild(body);
    toastEl.appendChild(flexWrap);
    container.appendChild(toastEl);

    if (typeof bootstrap !== 'undefined' && bootstrap.Toast) {
        new bootstrap.Toast(toastEl, { delay: duration }).show();
        toastEl.addEventListener('hidden.bs.toast', () => toastEl.remove());
    } else {
        setTimeout(() => toastEl.remove(), duration);
    }
}

/**
 * Verifies an authenticated Supabase session/user or redirects to login.
 * @param {{ redirectTo?: string, waitForOAuth?: boolean }} [options]
 */
export async function requireAuth({ redirectTo = 'index.html', waitForOAuth = false } = {}) {
    const supabase = getSupabase();
    if (!supabase) {
        if (typeof window !== 'undefined') window.location.replace(redirectTo);
        return null;
    }

    if (waitForOAuth) {
        const session = await waitForSession();
        if (!session) {
            window.location.replace(redirectTo);
            return null;
        }
        return { supabase, session, user: session.user };
    }

    const user = await getCurrentUser();
    if (!user) {
        if (typeof window !== 'undefined') window.location.replace(redirectTo);
        return null;
    }

    return { supabase, session: null, user };
}

/**
 * Hides any DOM elements marked with [data-feature="<key>"] when that feature
 * is disabled in window.FEATURES.
 */
export function applyFeatureFlags(root = typeof document !== 'undefined' ? document : null) {
    if (!root) return;
    const features = (typeof window !== 'undefined' && window.FEATURES) || {};
    root.querySelectorAll('[data-feature]').forEach((el) => {
        const key = el.getAttribute('data-feature');
        if (!key || features[key] !== true) {
            el.classList.add('d-none');
            el.setAttribute('aria-hidden', 'true');
        }
    });
}

/**
 * Renders the v1.0 primary bottom navigation bar, excluding deferred v1.5+ links
 * unless explicitly enabled in window.FEATURES.
 * @param {'home' | 'map' | 'inbox' | 'profile' | 'rewards'} activePage
 * @param {{ selector?: string }} [options]
 */
export function renderBottomNav(activePage, { selector = '#bottomNav' } = {}) {
    if (typeof document === 'undefined') return;
    const navEl = document.querySelector(selector);
    if (!navEl) return;

    const features = (typeof window !== 'undefined' && window.FEATURES) || {};
    const items = [
        { key: 'home', href: 'home.html', label: 'Home', icon: 'bi-house-door', activeIcon: 'bi-house-door-fill' },
        { key: 'map', href: 'map.html', label: 'Map', icon: 'bi-map', activeIcon: 'bi-map-fill' },
        ...(features.rewards
            ? [{ key: 'rewards', href: 'rewards.html', label: 'Rewards', icon: 'bi-gift', activeIcon: 'bi-gift-fill' }]
            : []),
        { key: 'inbox', href: 'inbox.html', label: 'Inbox', icon: 'bi-inbox', activeIcon: 'bi-inbox-fill' },
        { key: 'profile', href: 'profile.html', label: 'Profile', icon: 'bi-person', activeIcon: 'bi-person-fill' }
    ];

    navEl.className = 'navbar fixed-bottom bg-white shadow-sm border-top py-1 helpon-bottom-nav';
    navEl.setAttribute('aria-label', 'Primary navigation');
    navEl.innerHTML = '';

    const container = document.createElement('div');
    container.className = 'container';
    const row = document.createElement('div');
    row.className = 'd-flex justify-content-around w-100';

    for (const item of items) {
        const isActive = item.key === activePage;
        const link = document.createElement('a');
        link.href = item.href;
        link.className = `nav-item-link text-center ${isActive ? 'text-primary' : 'text-muted'} d-flex flex-column align-items-center py-2 text-decoration-none`;
        if (isActive) {
            link.setAttribute('aria-current', 'page');
        }

        const iconEl = document.createElement('i');
        iconEl.className = `bi ${isActive ? item.activeIcon : item.icon} fs-5`;
        iconEl.setAttribute('aria-hidden', 'true');

        const labelEl = document.createElement('span');
        labelEl.className = 'small';
        labelEl.textContent = item.label;

        link.appendChild(iconEl);
        link.appendChild(labelEl);
        row.appendChild(link);
    }

    container.appendChild(row);
    navEl.appendChild(container);
}
