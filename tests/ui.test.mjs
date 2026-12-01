import test from 'node:test';
import assert from 'node:assert/strict';

function makeElement(tagName) {
    const attributes = new Map();
    const classes = new Set();
    const listeners = new Map();
    const el = {
        tagName: tagName.toUpperCase(),
        id: '',
        href: '',
        textContent: '',
        children: [],
        get className() {
            return Array.from(classes).join(' ');
        },
        set className(val) {
            classes.clear();
            for (const c of String(val).split(/\s+/).filter(Boolean)) classes.add(c);
        },
        classList: {
            add: (...names) => names.forEach(n => classes.add(n)),
            remove: (...names) => names.forEach(n => classes.delete(n)),
            contains: (name) => classes.has(name)
        },
        setAttribute: (k, v) => attributes.set(k, String(v)),
        getAttribute: (k) => attributes.get(k) ?? null,
        appendChild: (child) => { el.children.push(child); return child; },
        addEventListener: (ev, fn) => listeners.set(ev, fn),
        remove: () => {},
        set innerHTML(val) {
            if (val === '') el.children = [];
        },
        querySelectorAll: () => []
    };
    return el;
}

const navElement = makeElement('nav');
const toastContainer = makeElement('div');
toastContainer.className = 'toast-container';

globalThis.window = {
    FEATURES: { rewards: false, kycVerification: false, ngoConsole: false },
    supabase: { auth: { async getUser() { return { data: { user: null }, error: null }; } } }
};

globalThis.document = {
    body: makeElement('body'),
    createElement: (tag) => makeElement(tag),
    querySelector: (sel) => {
        if (sel === '#bottomNav') return navElement;
        if (sel === '.toast-container') return toastContainer;
        return null;
    },
    querySelectorAll: () => []
};

const { renderBottomNav, showToast } = await import('../client/js/ui.js');

test('renderBottomNav hides Rewards when FEATURES.rewards is false and marks active page', () => {
    window.FEATURES = { rewards: false };
    renderBottomNav('map');

    const row = navElement.children[0].children[0];
    const hrefs = row.children.map(link => link.href);
    assert.deepEqual(hrefs, ['home.html', 'map.html', 'inbox.html', 'profile.html']);

    const mapLink = row.children.find(link => link.href === 'map.html');
    assert.equal(mapLink.getAttribute('aria-current'), 'page');
});

test('renderBottomNav includes Rewards only when FEATURES.rewards is true', () => {
    window.FEATURES = { rewards: true };
    renderBottomNav('home');

    const row = navElement.children[0].children[0];
    const hrefs = row.children.map(link => link.href);
    assert.deepEqual(hrefs, ['home.html', 'map.html', 'rewards.html', 'inbox.html', 'profile.html']);
});

test('showToast stores message via textContent and sanitizes unknown toast types', () => {
    toastContainer.children = [];
    showToast('<img src=x onerror=alert(1)>', 'evil-class', { duration: 10 });

    assert.equal(toastContainer.children.length, 1);
    const toast = toastContainer.children[0];
    assert.ok(toast.className.includes('text-bg-info'));
    const body = toast.children[0].children[0];
    assert.equal(body.textContent, '<img src=x onerror=alert(1)>');
});
