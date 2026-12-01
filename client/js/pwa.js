/**
 * HelpOn PWA Registration Helper
 * Registers /service-worker.js on core v1.0 pages and surfaces update notices.
 */

export async function registerServiceWorker({ onUpdate } = {}) {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
        return null;
    }

    try {
        const registration = await navigator.serviceWorker.register('/service-worker.js', {
            scope: '/'
        });

        registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing) return;

            installing.addEventListener('statechange', () => {
                if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                    console.info('[PWA] New HelpOn update installed and ready.');
                    if (typeof onUpdate === 'function') {
                        onUpdate(registration);
                    }
                }
            });
        });

        return registration;
    } catch (err) {
        console.warn('[PWA] Service Worker registration failed:', err);
        return null;
    }
}
