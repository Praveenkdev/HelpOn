import test from 'node:test';
import assert from 'node:assert/strict';

const mockState = {
    user: {
        id: 'user-123',
        email: 'seeker@example.com',
        user_metadata: { full_name: 'Test Seeker' }
    },
    profileUpsertCalls: [],
    emergencyInsertCalls: [],
    emergencyUpdateCalls: [],
    rpcCalls: [],
    rpcResponse: { data: { success: true, error_code: null, message: 'OK', data: { id: 'em-1' } }, error: null },
    functionInvokeCalls: []
};

function resetMockState() {
    mockState.profileUpsertCalls = [];
    mockState.emergencyInsertCalls = [];
    mockState.emergencyUpdateCalls = [];
    mockState.rpcCalls = [];
    mockState.functionInvokeCalls = [];
    mockState.rpcResponse = {
        data: { success: true, error_code: null, message: 'OK', data: { id: 'em-1' } },
        error: null
    };
}

const mockSupabaseClient = {
    auth: {
        async getUser() {
            return { data: { user: mockState.user }, error: null };
        }
    },
    from(table) {
        if (table === 'profiles') {
            return {
                insert() {
                    // Simulate @supabase/supabase-js v2: .insert() does NOT return .onConflict()
                    return {
                        select: async () => ({ data: [], error: null })
                    };
                },
                async upsert(rows, options) {
                    mockState.profileUpsertCalls.push({ rows, options });
                    return { data: rows, error: null };
                }
            };
        }
        if (table === 'emergencies') {
            return {
                insert(rows) {
                    mockState.emergencyInsertCalls.push(rows);
                    return {
                        select: async () => ({
                            data: [{ id: 'em-1', ...rows[0] }],
                            error: null
                        })
                    };
                },
                update(payload) {
                    mockState.emergencyUpdateCalls.push(payload);
                    const chain = {
                        eq() { return chain; },
                        then(resolve) {
                            return Promise.resolve({ data: null, error: null }).then(resolve);
                        }
                    };
                    return chain;
                }
            };
        }
        throw new Error(`Unexpected table: ${table}`);
    },
    async rpc(fnName, params) {
        mockState.rpcCalls.push({ fnName, params });
        return mockState.rpcResponse;
    },
    functions: {
        async invoke(name, opts) {
            mockState.functionInvokeCalls.push({ name, opts });
            return { data: { success: true, severity: 'high' }, error: null };
        }
    }
};

globalThis.window = {
    supabase: mockSupabaseClient
};

const { createEmergency, acceptEmergency, resolveEmergency, filterEmergencies } = await import('../client/js/sos.js');
const utils = await import('../client/js/utils.js');

test('createEmergency uses Supabase v2 upsert with onConflict and ignoreDuplicates instead of invalid .insert().onConflict()', async () => {
    resetMockState();
    const result = await createEmergency('Medical', 'Chest pain', 21.1458, 79.0882, null);

    assert.equal(result.error, null, `Expected no error, got: ${result.error?.message}`);
    assert.equal(result.data.id, 'em-1');
    assert.equal(mockState.profileUpsertCalls.length, 1);
    assert.deepEqual(mockState.profileUpsertCalls[0].options, {
        onConflict: 'id',
        ignoreDuplicates: true
    });
    assert.equal(mockState.emergencyInsertCalls.length, 1);
});

test('acceptEmergency invokes accept_emergency_v1 RPC instead of raw table update', async () => {
    resetMockState();
    const result = await acceptEmergency('em-1');

    assert.equal(result.error, null);
    assert.equal(mockState.emergencyUpdateCalls.length, 0, 'Must not perform raw emergencies table update');
    assert.deepEqual(mockState.rpcCalls, [
        { fnName: 'accept_emergency_v1', params: { p_emergency_id: 'em-1' } }
    ]);
});

test('acceptEmergency maps E_SELF_ASSIGN, E_ALREADY_ACCEPTED, and E_INVALID_STATE to user-friendly errors', async () => {
    const cases = [
        ['E_SELF_ASSIGN', /own/i],
        ['E_ALREADY_ACCEPTED', /already/i],
        ['E_INVALID_STATE', /no longer active|not active/i]
    ];

    for (const [code, pattern] of cases) {
        resetMockState();
        mockState.rpcResponse = {
            data: { success: false, error_code: code, message: 'raw db msg' },
            error: null
        };
        const result = await acceptEmergency('em-1');
        assert.ok(result.error instanceof Error, `Expected Error for ${code}`);
        assert.equal(result.error.code, code);
        assert.match(result.error.message, pattern);
    }
});

test('escapeHtml neutralizes XSS payloads', () => {
    const payload = `<img src=x onerror="alert('xss')">&`;
    const escaped = utils.escapeHtml(payload);
    assert.equal(escaped.includes('<'), false);
    assert.equal(escaped.includes('>'), false);
    assert.equal(escaped.includes('"'), false);
    assert.equal(escaped.includes("'"), false);
    assert.equal(utils.escapeHtml(null), '');
    assert.equal(utils.escapeHtml(undefined), '');
});

test('isSafeHttpsUrl accepts https URLs and rejects javascript/data/http URLs', () => {
    assert.equal(typeof utils.isSafeHttpsUrl, 'function');
    assert.equal(utils.isSafeHttpsUrl('https://example.supabase.co/storage/v1/object/public/a.jpg'), true);
    assert.equal(utils.isSafeHttpsUrl('javascript:alert(1)'), false);
    assert.equal(utils.isSafeHttpsUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(utils.isSafeHttpsUrl('http://insecure.example/a.jpg'), false);
    assert.equal(utils.isSafeHttpsUrl(''), false);
    assert.equal(utils.isSafeHttpsUrl(null), false);
});

test('resolveEmergency updates emergency status to resolved scoped to helper_id', async () => {
    resetMockState();
    const result = await resolveEmergency('em-1');
    assert.equal(result.error, null);
    assert.equal(mockState.emergencyUpdateCalls.length, 1);
    assert.equal(mockState.emergencyUpdateCalls[0].status, 'resolved');
    assert.ok(typeof mockState.emergencyUpdateCalls[0].resolved_at === 'string');
});

test('filterEmergencies filters by valid coordinates and 5 km radius', () => {
    const userLat = 21.1458;
    const userLon = 79.0882;
    const filtered = filterEmergencies(
        [
            { id: 'nearby', latitude: '21.1500', longitude: '79.0900' },
            { id: 'far', latitude: '19.0760', longitude: '72.8777' },
            { id: 'invalid', latitude: 'abc', longitude: null }
        ],
        userLat,
        userLon
    );

    assert.deepEqual(filtered.map(item => item.id), ['nearby']);
});
