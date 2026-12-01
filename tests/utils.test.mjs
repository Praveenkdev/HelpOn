import test from 'node:test';
import assert from 'node:assert/strict';

import {
    escapeHtml,
    isSafeHttpsUrl,
    getDistanceKm,
    formatDistance,
    formatTimeAgo,
    buildDirectionsLink
} from '../client/js/utils.js';

test('escapeHtml escapes special HTML characters and handles nullish inputs', () => {
    assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    assert.equal(escapeHtml("O'Reilly & Co"), 'O&#39;Reilly &amp; Co');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(42), '42');
});

test('isSafeHttpsUrl strictly permits https URLs', () => {
    assert.equal(isSafeHttpsUrl('https://cdn.example.com/photo.jpg'), true);
    assert.equal(isSafeHttpsUrl('  https://example.org/a?b=1  '), true);
    assert.equal(isSafeHttpsUrl('http://example.org/a.jpg'), false);
    assert.equal(isSafeHttpsUrl('javascript:alert(1)'), false);
    assert.equal(isSafeHttpsUrl('data:image/svg+xml,<svg onload=alert(1)>'), false);
    assert.equal(isSafeHttpsUrl('not a url'), false);
});

test('getDistanceKm computes accurate Haversine distance and formatDistance formats units', () => {
    const samePoint = getDistanceKm(21.1458, 79.0882, 21.1458, 79.0882);
    assert.equal(samePoint, 0);

    // Nagpur to Mumbai is ~680-710 km straight line
    const nagpurToMumbai = getDistanceKm(21.1458, 79.0882, 19.0760, 72.8777);
    assert.ok(nagpurToMumbai > 650 && nagpurToMumbai < 750, `Unexpected distance: ${nagpurToMumbai}`);

    assert.equal(formatDistance(0.45), '450 m');
    assert.equal(formatDistance(2.34), '2.3 km');
    assert.equal(formatDistance(Number.NaN), 'Unknown');
});

test('formatTimeAgo handles recent, past, and invalid dates', () => {
    assert.equal(formatTimeAgo(null), 'Just now');
    assert.equal(formatTimeAgo('invalid-date'), 'Just now');
    assert.equal(formatTimeAgo(new Date().toISOString()), 'Just now');
    const tenMinsAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    assert.equal(formatTimeAgo(tenMinsAgo), '10m ago');
});

test('buildDirectionsLink constructs a Google Maps directions URL', () => {
    assert.equal(
        buildDirectionsLink(21.1458, 79.0882),
        'https://www.google.com/maps/dir/?api=1&destination=21.1458,79.0882'
    );
});
