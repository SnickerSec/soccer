import { describe, test, expect } from '@jest/globals';
import { syncMessage } from '../src/modules/sync-message.js';

describe('syncMessage', () => {
    test('says nothing when there is nothing to add', () => {
        expect(syncMessage('Game update', { success: true })).toBeNull();
        expect(syncMessage('Game update', { success: true, queued: true })).toBeNull();
        expect(syncMessage('Game update', { success: false, error: 'No team selected' })).toBeNull();
        expect(syncMessage('Game update', undefined)).toBeNull();
    });

    test('a queued change is on its way, not lost', () => {
        const message = syncMessage('Game update', { success: false, queued: true, error: 'boom' });
        expect(message.level).toBe('info');
        expect(message.text).toContain('will be sent to the team automatically');
        expect(message.text).not.toContain('boom');
    });

    test('a refused change gives the reason and what happens next', () => {
        const message = syncMessage('Game update', { success: false, error: 'Insufficient permissions' });
        expect(message.level).toBe('error');
        expect(message.text).toContain('Insufficient permissions');
        expect(message.text).toContain('next sync will undo it');
    });
});
