import { jest, describe, test, expect, beforeEach, afterEach } from '@jest/globals';

/**
 * A CSRF failure is not the server's verdict on the write.
 *
 * It is a 403 like a viewer's, and the sync queue drops those for good.
 */
const reply = (status, body) => ({
    ok: status < 400,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body
});
const CSRF = () => reply(403, { error: 'Invalid or missing CSRF token' });

describe('a write and its CSRF token', () => {
    const realFetch = globalThis.fetch;
    let api;
    let writes;
    let tokens;
    let answerWrite;

    beforeEach(async () => {
        jest.resetModules();
        writes = [];
        tokens = ['first', 'second'];
        globalThis.fetch = async (url, options) => {
            if (url === '/api/csrf-token') {
                const token = tokens.shift();
                if (!token) throw new Error('Failed to fetch');
                return reply(200, { token });
            }
            writes.push(options.headers['x-csrf-token']);
            return answerWrite(options.headers['x-csrf-token']);
        };
        ({ api } = await import('../src/modules/api-client.js'));
    });
    afterEach(() => { globalThis.fetch = realFetch; });

    test('a stale token is replaced and the write sent again', async () => {
        answerWrite = (token) => (token === 'second' ? reply(200, { success: true }) : CSRF());
        expect(await api.put('/api/games/1', {})).toEqual({ success: true });
        expect(writes).toEqual(['first', 'second']);
    });

    test('with no token to be had, the failure does not read as a refusal', async () => {
        tokens = [];
        answerWrite = CSRF;
        const result = await api.put('/api/games/1', {});
        expect(result).toMatchObject({ success: false, status: 0 });
        expect(writes).toHaveLength(2);
    });

    test('a refusal about the write itself is passed on, and sent once', async () => {
        answerWrite = () => reply(403, { success: false, error: 'Insufficient permissions' });
        expect(await api.put('/api/games/1', {})).toMatchObject({ success: false, status: 403 });
        expect(writes).toHaveLength(1);
    });
});
