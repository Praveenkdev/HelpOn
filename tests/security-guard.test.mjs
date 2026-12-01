import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const CLIENT_DIR = path.resolve('client');

function collectClientFiles() {
    const files = [];
    for (const entry of fs.readdirSync(CLIENT_DIR, { withFileTypes: true })) {
        if (entry.isFile() && (entry.name.endsWith('.html') || entry.name === 'manifest.json' || entry.name === 'service-worker.js' || entry.name === 'config.js')) {
            files.push(path.join(CLIENT_DIR, entry.name));
        }
    }
    const jsDir = path.join(CLIENT_DIR, 'js');
    for (const entry of fs.readdirSync(jsDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith('.js')) {
            files.push(path.join(jsDir, entry.name));
        }
    }
    return files;
}

test('no /client/ hardcoded paths exist in frontend HTML, JS, manifest, or service-worker', () => {
    const offenders = [];
    for (const filePath of collectClientFiles()) {
        const content = fs.readFileSync(filePath, 'utf8');
        if (content.includes('/client/')) {
            offenders.push(path.relative(process.cwd(), filePath));
        }
    }
    assert.deepEqual(offenders, [], `Found /client/ path references in: ${offenders.join(', ')}`);
});

test('no unescaped emergency or user fields are interpolated into innerHTML/insertAdjacentHTML', () => {
    const dangerousPatterns = [
        /\$\{e\.type\}/,
        /\$\{e\.description\}/,
        /\$\{e\.image_url\}/,
        /\$\{e\.id\}/,
        /\$\{e\.user_id\}/,
        /\$\{faq\.question\}/,
        /\$\{faq\.answer\}/,
        /chat-user">\$\{msg\}/,
        /toast-body">\$\{m\}/
    ];

    const violations = [];
    for (const filePath of collectClientFiles()) {
        if (filePath.endsWith('supabase-sdk.js')) continue;
        const content = fs.readFileSync(filePath, 'utf8');
        for (const pattern of dangerousPatterns) {
            if (pattern.test(content)) {
                violations.push(`${path.relative(process.cwd(), filePath)} matched ${pattern}`);
            }
        }
    }

    assert.deepEqual(violations, [], `Unescaped template interpolation found:\n${violations.join('\n')}`);
});

test('service-worker caches dynamically for same-origin and helpon.netlify.app', () => {
    const sw = fs.readFileSync(path.join(CLIENT_DIR, 'service-worker.js'), 'utf8');
    assert.ok(sw.includes('self.location.origin'), 'Service worker must support self.location.origin');
    assert.ok(sw.includes('helpon.netlify.app'), 'Service worker must support helpon.netlify.app');
});

test('no dead CONFIG.API_BASE_URL references exist in frontend files', () => {
    const offenders = [];
    for (const filePath of collectClientFiles()) {
        const content = fs.readFileSync(filePath, 'utf8');
        if (content.includes('API_BASE_URL')) {
            offenders.push(path.relative(process.cwd(), filePath));
        }
    }
    assert.deepEqual(offenders, [], `Found dead API_BASE_URL references in: ${offenders.join(', ')}`);
});

test('deploy workflow uses Supabase CLI v3 --remote and --yes for Edge Function deploys', () => {
    const deployYml = fs.readFileSync(path.resolve('.github/workflows/deploy.yml'), 'utf8');
    const deployLines = deployYml
        .split(/\r?\n/)
        .filter((line) => line.includes('supabase functions deploy'));
    assert.ok(deployLines.length >= 2, 'Expected Edge Function deploy commands in deploy.yml');
    for (const line of deployLines) {
        assert.ok(!line.includes('--project-ref'), `Deprecated --project-ref found: ${line.trim()}`);
        assert.ok(line.includes('--remote='), `Missing --remote= flag in: ${line.trim()}`);
        assert.ok(line.includes('--yes'), `Missing --yes flag for non-interactive Supabase CLI v3: ${line.trim()}`);
    }
});
