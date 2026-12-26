/**
 * What to tell the coach about a change that did not reach the team.
 *
 * Every handler used to word this itself, and all of them said "saved locally
 * only" about a change that was queued and would go out by itself. A coach who
 * reads that does the edit again, or gives up on it.
 *
 * Returns null when there is nothing to add: it was saved, or it was queued
 * with no signal, which the sync status in the header already shows.
 *
 * @param {string} what - The change, as the start of a sentence: 'Match update'
 * @param {object} result - What a push in sync.js returned
 * @returns {{level: 'info'|'error', text: string}|null}
 */
export function syncMessage(what, result) {
    if (!result || result.success || result.error === 'No team selected') return null;

    if (result.queued) {
        return {
            level: 'info',
            text: `${what}: saved on this device. It will be sent to the team automatically.`
        };
    }

    // Final, and the next pull puts the server's copy back over it, so the
    // coach has to hear that now rather than find it undone later.
    return {
        level: 'error',
        text: `${what} not saved for the team: ${result.error || 'the server refused it'}. `
            + 'The next sync will undo it here.'
    };
}
