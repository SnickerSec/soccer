/**
 * The offline queue drains before the cloud pull overwrites local storage.
 *
 * sync() replaces ayso_players / ayso_lineup_history with the server's copy
 * outright. Pulling before pushing therefore discards edits made at the field:
 * the roster they were queued against is gone, and the queue entries sit in
 * localStorage unnoticed.
 *
 * processQueue() used to run only from the 'online' event, which fires on a
 * transition — so an app reopened on wifi never saw one and never drained.
 */

import { jest, describe, test, expect, beforeEach } from '@jest/globals';

/** Order-sensitive log of what reached the network, in the order it did. */
let calls = [];
let store = {};
/** What each roster write was given, so a replayed entry's version is visible. */
let rosterWrites = [];
/** What the server does with a write. Reassigned by the tests that need it to fail. */
let rosterResult;
let gameResult;
let gameUpdateResult;
let gameDeleteResult;
let fixtureResult;
let fixtureUpdateResult;
let fixtureDeleteResult;
let bulkFixturesResult;
/** What the server's schedule holds, for the pull sync() now makes. */
let serverFixtures;
/** How the server says the team plays, and what it does with a write. */
let serverSettings;
let settingsResult;
/** What each settings write was given, and which team it was addressed to. */
let settingsWrites = [];
/** The team each roster, game and match write was addressed to, in order. */
let writeTeams = [];

jest.unstable_mockModule('../src/modules/storage.js', () => ({
    safeGetFromStorage: (key) => (key in store ? store[key] : null),
    safeSetToStorage: (key, value) => { store[key] = value; },
    safeParseJSON: (raw, fallback) => {
        try {
            return raw ? JSON.parse(raw) : fallback;
        } catch {
            return fallback;
        }
    },
    clearTeamScopedData: () => {}
}));

jest.unstable_mockModule('../src/modules/api-client.js', () => ({
    isAuthenticated: async () => true
}));

jest.unstable_mockModule('../src/modules/auth.js', () => ({
    getCurrentUser: async () => ({ id: 'user-1', email: 'coach@example.com' }),
    getUserSettings: async () => ({ default_team_id: 'team-1' }),
    updateUserSettings: async () => ({ success: true })
}));

jest.unstable_mockModule('../src/modules/cloud-storage.js', () => ({
    getTeams: async () => ({ success: true, data: [] }),
    createTeam: async () => ({ success: true, data: { id: 'team-1' } }),
    getPlayers: async () => {
        calls.push('pull:getPlayers');
        return { success: true, data: [{ name: 'Server Roster' }] };
    },
    getGames: async () => {
        calls.push('pull:getGames');
        return { success: true, data: [] };
    },
    getFixtures: async () => {
        calls.push('pull:getFixtures');
        return serverFixtures();
    },
    replaceRoster: async (teamId, players, expectedVersion, renames) => {
        writeTeams.push(`roster:${teamId}`);
        calls.push(`push:replaceRoster:${players.map(p => p.name).join(',')}`);
        rosterWrites.push({ players, expectedVersion, renames });
        return rosterResult(players);
    },
    saveGame: async (teamId, game) => {
        writeTeams.push(`game:${teamId}`);
        calls.push(`push:saveGame:${game.name}`);
        return gameResult(game);
    },
    saveFixture: async (teamId, fixture) => {
        writeTeams.push(`fixture:${teamId}`);
        calls.push(`push:saveFixture:${fixture.opponent}`);
        return fixtureResult(fixture);
    },
    updateGame: async (gameId, updates) => {
        calls.push(`push:updateGame:${gameId}`);
        return gameUpdateResult(gameId, updates);
    },
    deleteGame: async (gameId) => {
        calls.push(`push:deleteGame:${gameId}`);
        return gameDeleteResult(gameId);
    },
    updateFixture: async (fixtureId, updates) => {
        calls.push(`push:updateFixture:${fixtureId}`);
        return fixtureUpdateResult(fixtureId, updates);
    },
    deleteFixture: async (fixtureId) => {
        calls.push(`push:deleteFixture:${fixtureId}`);
        return fixtureDeleteResult(fixtureId);
    },
    bulkImportGames: async () => ({ success: true }),
    bulkUpdateFixtures: async (teamId, ids, updates) => {
        calls.push(`push:bulkUpdateFixtures:${teamId}:${ids.join(',')}:${JSON.stringify(updates)}`);
        return fixtureUpdateResult(ids, updates);
    },
    bulkImportFixtures: async (teamId, fixtures) => {
        writeTeams.push(`bulk:${teamId}`);
        calls.push(`push:bulkImportFixtures:${fixtures.map(f => f.opponent).join(',')}`);
        return bulkFixturesResult(fixtures);
    },
    getTeamSettings: async () => {
        calls.push('pull:getTeamSettings');
        return serverSettings();
    },
    saveTeamSettings: async (teamId, settings) => {
        calls.push(`push:saveTeamSettings:${teamId}`);
        settingsWrites.push({ teamId, settings });
        return settingsResult(settings);
    }
}));

/**
 * A fresh copy of the module per test. sync.js keeps currentTeamId and the
 * status at module level, so a shared import would let an initSync in one test
 * satisfy the "no team selected" guard in another.
 */
async function loadSync() {
    jest.resetModules();
    return import('../src/modules/sync.js');
}

let initSync;
let processQueue;
let pushGame;
let pushGameUpdate;
let pushGameDelete;
let pushGamesDelete;
let pushFixturesDelete;
let pushFixturesUpdate;
let pushFixture;
let pushFixturesBulk;
let pushFixtureUpdate;
let pushFixtureDelete;
let pushSettings;
let pushPlayers;
let setCurrentTeam;
let sync;

/** Queue entries as pushPlayers/pushGame would have written them offline. */
function queueOfflineRosterEdit(players) {
    store['ayso_sync_queue'] = JSON.stringify([
        { entityType: 'players', action: 'bulk_update', data: players, timestamp: 1 }
    ]);
}

/** Whatever the caller wants queued, as processQueue will read it back. */
function queueEntries(...entries) {
    store['ayso_sync_queue'] = JSON.stringify(entries);
}

const queuedRoster = (players, context = {}) =>
    ({ entityType: 'players', action: 'bulk_update', data: players, timestamp: 1, ...context });

const queuedGame = (game) =>
    ({ entityType: 'games', action: 'save', data: game, timestamp: 2 });

const queuedGameUpdate = (id, updates) =>
    ({ entityType: 'games', action: 'update', data: { id, updates }, timestamp: 2 });

const queuedGameDelete = (id) =>
    ({ entityType: 'games', action: 'delete', data: { id }, timestamp: 2 });

const queuedFixture = (fixture) =>
    ({ entityType: 'fixtures', action: 'save', data: fixture, timestamp: 3 });

const queuedFixturesBulk = (fixtures) =>
    ({ entityType: 'fixtures', action: 'bulk_save', data: fixtures, timestamp: 3 });

const queuedFixtureUpdate = (id, updates) =>
    ({ entityType: 'fixtures', action: 'update', data: { id, updates }, timestamp: 3 });

const queuedFixtureDelete = (id) =>
    ({ entityType: 'fixtures', action: 'delete', data: { id }, timestamp: 3 });

const queuedSettings = (settings, teamId) =>
    ({ entityType: 'settings', action: 'update', teamId, data: settings, timestamp: 4 });

/** How this device has the team set up. */
const localSettings = () => JSON.parse(store['ayso_settings'] || '{}');

/** The schedule as this device has it. */
const localFixtures = () => JSON.parse(store['ayso_schedule_fixtures'] || '[]');

const setLocalFixtures = (fixtures) => {
    store['ayso_schedule_fixtures'] = JSON.stringify(fixtures);
};

const remainingQueue = () => JSON.parse(store['ayso_sync_queue']);

/**
 * A signed-in session with a team selected, and nothing left queued.
 *
 * processQueue refuses to run without a team, and initSync is what picks one —
 * but it also drains, so the queue is filled after it rather than before.
 */
async function signInWithTeam() {
    await initSync();
    calls = [];
    rosterWrites = [];
    settingsWrites = [];
    store['ayso_sync_queue'] = JSON.stringify([]);
}

beforeEach(async () => {
    calls = [];
    store = {};
    rosterWrites = [];
    rosterResult = (players) => ({ success: true, data: players, version: 2 });
    gameResult = (game) => ({ success: true, data: { ...game, id: 'cloud-1' } });
    gameUpdateResult = () => ({ success: true });
    gameDeleteResult = () => ({ success: true });
    fixtureResult = (fixture) => ({ success: true, data: { ...fixture, id: 'cloud-fix-1' } });
    bulkFixturesResult = (fixtures) => ({
        success: true,
        data: fixtures.map((f, i) => ({ ...f, id: `cloud-bulk-${i + 1}` }))
    });
    fixtureUpdateResult = () => ({ success: true });
    fixtureDeleteResult = () => ({ success: true });
    serverFixtures = () => ({ success: true, data: [] });
    serverSettings = () => ({ success: true, data: {} });
    settingsResult = (settings) => ({ success: true, data: settings });
    settingsWrites = [];
    writeTeams = [];
    // Set by a completed first sign-in; leaving it unset runs the migration path
    globalThis.localStorage = { getItem: () => 'completed', setItem: () => {} };
    globalThis.navigator = { onLine: true };
    ({
        initSync, sync, processQueue, pushGame, pushGameUpdate, pushGameDelete,
        pushGamesDelete, pushFixturesDelete, pushFixturesUpdate,
        pushFixture, pushFixturesBulk, pushFixtureUpdate, pushFixtureDelete, pushSettings,
        pushPlayers, setCurrentTeam
    } = await loadSync());
});

describe('initSync', () => {
    test('pushes queued offline edits before pulling from the cloud', async () => {
        queueOfflineRosterEdit([{ name: 'Edited At The Field' }]);

        await initSync();

        expect(calls).toEqual([
            'push:replaceRoster:Edited At The Field',
            'pull:getPlayers',
            'pull:getGames',
            'pull:getFixtures',
            'pull:getTeamSettings'
        ]);
    });

    test('the queued roster reaches the server rather than being overwritten', async () => {
        queueOfflineRosterEdit([{ name: 'Edited At The Field' }]);

        await initSync();

        expect(calls).toContain('push:replaceRoster:Edited At The Field');
        // Drained, not left behind for an 'online' event that may never fire
        expect(JSON.parse(store['ayso_sync_queue'])).toEqual([]);
    });

    test('still pulls when there is nothing queued', async () => {
        await initSync();

        expect(calls).toEqual([
            'pull:getPlayers', 'pull:getGames', 'pull:getFixtures', 'pull:getTeamSettings'
        ]);
    });

    test('the pull lands after the push, so local storage ends up current', async () => {
        queueOfflineRosterEdit([{ name: 'Edited At The Field' }]);

        await initSync();

        expect(JSON.parse(store['ayso_players'])).toEqual([{ name: 'Server Roster' }]);
    });
});

describe('processQueue', () => {
    test('keeps the queue when offline rather than dropping it', async () => {
        globalThis.navigator = { onLine: false };
        queueOfflineRosterEdit([{ name: 'Edited At The Field' }]);

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(JSON.parse(store['ayso_sync_queue'])).toHaveLength(1);
    });

    test('keeps the queue when no team is selected, since a push needs one', async () => {
        // No initSync, so currentTeamId is still null
        queueOfflineRosterEdit([{ name: 'Edited At The Field' }]);

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(calls).toEqual([]);
        expect(JSON.parse(store['ayso_sync_queue'])).toHaveLength(1);
    });

    test('reports nothing to do on an empty queue', async () => {
        const result = await processQueue();

        expect(result).toEqual({ success: true, processed: 0 });
    });
});

/**
 * What happens to an entry that cannot be replayed.
 *
 * The queue is the only copy of an edit made at the field: local storage holds
 * the roster, but the fact that it has not reached the server yet lives here
 * alone. So the rule is that an entry leaves the queue when, and only when, the
 * server has taken it.
 */
describe('processQueue and the entries it cannot replay', () => {
    beforeEach(signInWithTeam);

    test('a write the server refuses stays queued for the next try', async () => {
        rosterResult = () => ({ success: false, error: 'Server error' });
        queueEntries(queuedRoster([{ name: 'Edited At The Field' }]));

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(remainingQueue()).toHaveLength(1);
        expect(remainingQueue()[0].data).toEqual([{ name: 'Edited At The Field' }]);
    });

    test('a write that throws stays queued rather than taking the drain down', async () => {
        rosterResult = () => { throw new Error('Network down mid-flight'); };
        queueEntries(queuedRoster([{ name: 'Edited At The Field' }]), queuedGame({ name: 'Game 1' }));

        const result = await processQueue();

        // The game after it still went out
        expect(result.processed).toBe(1);
        expect(calls).toContain('push:saveGame:Game 1');
        expect(remainingQueue()).toHaveLength(1);
        expect(remainingQueue()[0].entityType).toBe('players');
    });

    test('the ones that landed are dropped and the one that did not is kept', async () => {
        gameResult = (game) => ({ success: game.name !== 'Game 2' });
        queueEntries(
            queuedGame({ name: 'Game 1' }),
            queuedGame({ name: 'Game 2' }),
            queuedGame({ name: 'Game 3' })
        );

        const result = await processQueue();

        expect(result.processed).toBe(2);
        expect(remainingQueue().map(item => item.data.name)).toEqual(['Game 2']);
    });

    test('an entry this build has no branch for is kept, not silently dropped', async () => {
        // Queued by a newer build, or a type added to queueChange and forgotten
        // here: falling through every branch used to discard it
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        queueEntries({ entityType: 'settings', action: 'save', data: { theme: 'dark' }, timestamp: 4 });

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(calls).toEqual([]);
        expect(remainingQueue()).toHaveLength(1);
        expect(remainingQueue()[0].data).toEqual({ theme: 'dark' });
        warn.mockRestore();
    });

    test('a queued action of the wrong kind is kept too', async () => {
        // The entity is one this build knows; the action is not
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        queueEntries({ entityType: 'games', action: 'archive', data: { id: 'game-1' }, timestamp: 5 });

        await processQueue();

        expect(calls).toEqual([]);
        expect(remainingQueue()).toHaveLength(1);
        warn.mockRestore();
    });
});

/**
 * The version a replayed roster carries.
 *
 * A queue entry records the version it was built on so the replay can be merged
 * against whatever happened in between. Entries written before that existed
 * have none, and have to keep writing unconditionally: refusing them would
 * strand edits that are already queued when a coach's app updates.
 */
describe('processQueue and game edits', () => {
    beforeEach(signInWithTeam);

    test('replays a queued edit', async () => {
        queueEntries(queuedGameUpdate('cloud-1', { notes: 'Won 3-1' }));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(calls).toEqual(['push:updateGame:cloud-1']);
        expect(remainingQueue()).toEqual([]);
    });

    test('replays a queued delete', async () => {
        queueEntries(queuedGameDelete('cloud-1'));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(calls).toEqual(['push:deleteGame:cloud-1']);
        expect(remainingQueue()).toEqual([]);
    });

    test('drops an edit to a game that has since been deleted', async () => {
        gameUpdateResult = () => ({ success: false, status: 404, error: 'Game not found' });
        queueEntries(queuedGameUpdate('cloud-1', { notes: 'Won' }));

        const result = await processQueue();

        // Nothing left to edit, so retrying it on every drain forever is no use
        expect(result.processed).toBe(1);
        expect(remainingQueue()).toEqual([]);
    });

    test('keeps an edit the server failed on', async () => {
        gameUpdateResult = () => ({ success: false, status: 500, error: 'boom' });
        queueEntries(queuedGameUpdate('cloud-1', { notes: 'Won' }));

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(remainingQueue()).toEqual([expect.objectContaining(queuedGameUpdate('cloud-1', { notes: 'Won' }))]);
    });
});

describe('processQueue and roster versions', () => {
    beforeEach(signInWithTeam);

    test('replays an entry against the version it was built on', async () => {
        queueEntries(queuedRoster([{ name: 'Ana' }], {
            expectedVersion: 7,
            base: [{ name: 'Ana' }],
            renames: [{ from: 'Anna', to: 'Ana' }]
        }));

        await processQueue();

        expect(rosterWrites).toHaveLength(1);
        expect(rosterWrites[0].expectedVersion).toBe(7);
        expect(rosterWrites[0].renames).toEqual([{ from: 'Anna', to: 'Ana' }]);
    });

    test('an entry from before versions existed writes unconditionally', async () => {
        queueEntries(queuedRoster([{ name: 'Ana' }]));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(rosterWrites[0].expectedVersion).toBeUndefined();
        expect(remainingQueue()).toEqual([]);
    });
});

/**
 * pushGame writes locally first, then either sends or queues.
 *
 * The local write is what makes the app usable with no signal; the queue is
 * what gets the game to the other coaches once there is one.
 */
describe('pushGame', () => {
    beforeEach(signInWithTeam);

    test('offline, the game is saved locally and queued', async () => {
        globalThis.navigator = { onLine: false };

        const result = await pushGame({ id: 'local-1', name: 'vs Rovers' });

        expect(result).toEqual({ success: true, queued: true });
        expect(calls).toEqual([]);
        expect(JSON.parse(store['ayso_lineup_history'])).toEqual([
            { id: 'local-1', name: 'vs Rovers' }
        ]);
        expect(remainingQueue()).toHaveLength(1);
        expect(remainingQueue()[0].entityType).toBe('games');
    });

    test('online, the server copy replaces the local one, id and all', async () => {
        const result = await pushGame({ id: 'local-1', name: 'vs Rovers' });

        expect(result.success).toBe(true);
        expect(calls).toEqual(['push:saveGame:vs Rovers']);
        // The cloud id is what a later update or delete is addressed to
        expect(JSON.parse(store['ayso_lineup_history'])).toEqual([
            { id: 'cloud-1', name: 'vs Rovers' }
        ]);
        expect(remainingQueue()).toEqual([]);
    });

    test('a game the server refuses is still the local copy', async () => {
        gameResult = () => ({ success: false, error: 'Server error' });

        const result = await pushGame({ id: 'local-1', name: 'vs Rovers' });

        expect(result.success).toBe(false);
        expect(JSON.parse(store['ayso_lineup_history'])).toEqual([
            { id: 'local-1', name: 'vs Rovers' }
        ]);
    });
    /*
     * Queueing on navigator.onLine alone meant a game saved on a bar of LTE —
     * the phone believes it is online, the request dies — was kept on the
     * device only. sync() replaces local history with the server's list, so
     * the next pull removed a game the coach had been told was saved.
     */
    test('a game the server fails on is queued rather than lost at the next pull', async () => {
        gameResult = () => ({ success: false, status: 502, error: 'Bad gateway' });

        const result = await pushGame({ id: 'local-1', name: 'vs Rovers' });

        expect(result).toMatchObject({ success: false, queued: true });
        expect(remainingQueue()).toEqual([
            expect.objectContaining({
                entityType: 'games',
                action: 'save',
                data: { id: 'local-1', name: 'vs Rovers' }
            })
        ]);
    });

    test('a game whose request never lands is queued', async () => {
        gameResult = () => { throw new Error('Failed to fetch'); };

        const result = await pushGame({ id: 'local-1', name: 'vs Rovers' });

        expect(result).toMatchObject({ success: false, queued: true });
        expect(remainingQueue()).toHaveLength(1);
    });

    test('a refusal that will never succeed is not parked in the queue', async () => {
        gameResult = () => ({ success: false, status: 400, error: 'Game name is required' });
        await pushGame({ id: 'local-1', name: '' });

        gameResult = () => ({ success: false, status: 403, error: 'Insufficient permissions' });
        const result = await pushGame({ id: 'local-2', name: 'vs Rovers' });

        expect(result.queued).toBeUndefined();
        expect(remainingQueue()).toEqual([]);
    });

    test('the failed game reaches the server on the next drain', async () => {
        gameResult = () => ({ success: false, status: 502, error: 'Bad gateway' });
        await pushGame({ id: 'local-1', name: 'vs Rovers' });

        gameResult = (game) => ({ success: true, data: { ...game, id: 'cloud-1' } });
        calls = [];
        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(calls).toEqual(['push:saveGame:vs Rovers']);
        expect(remainingQueue()).toEqual([]);
    });

    test('a queued game the route will always refuse is dropped by the drain', async () => {
        gameResult = () => ({ success: false, status: 403, error: 'Insufficient permissions' });
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(remainingQueue()).toEqual([]);
    });

    test('a queued game the server failed on stays queued', async () => {
        gameResult = () => ({ success: false, status: 500, error: 'Server error' });
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(remainingQueue()).toHaveLength(1);
    });
});

/**
 * Editing and deleting a saved game.
 *
 * Both used to stop at the device. sync() replaces local history with the
 * server's list outright, so a note written after the match was lost at the
 * next pull, and a deleted game came back with it.
 */
describe('pushGameUpdate', () => {
    beforeEach(async () => {
        await signInWithTeam();
        store['ayso_lineup_history'] = JSON.stringify([
            { id: 'cloud-1', name: 'vs Rovers', notes: '' }
        ]);
    });

    test('writes the edit locally and sends it', async () => {
        const result = await pushGameUpdate('cloud-1', { notes: 'Won 3-1' });

        expect(result.success).toBe(true);
        expect(calls).toEqual(['push:updateGame:cloud-1']);
        expect(JSON.parse(store['ayso_lineup_history'])[0].notes).toBe('Won 3-1');
    });

    test('offline, the edit is kept locally and queued', async () => {
        globalThis.navigator = { onLine: false };

        const result = await pushGameUpdate('cloud-1', { notes: 'Won 3-1' });

        expect(result).toEqual({ success: true, queued: true });
        expect(calls).toEqual([]);
        expect(JSON.parse(store['ayso_lineup_history'])[0].notes).toBe('Won 3-1');
        expect(remainingQueue()[0]).toMatchObject({
            entityType: 'games', action: 'update', data: { id: 'cloud-1', updates: { notes: 'Won 3-1' } }
        });
    });

    test('an edit the server refuses is queued rather than lost', async () => {
        gameUpdateResult = () => ({ success: false, error: 'nope' });

        await pushGameUpdate('cloud-1', { notes: 'Won 3-1' });

        expect(remainingQueue()[0]).toMatchObject({ action: 'update', data: { id: 'cloud-1' } });
    });

    test('an edit to a game still queued for creation goes into that entry', async () => {
        globalThis.navigator = { onLine: false };
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));

        await pushGameUpdate('local-1', { notes: 'Won 3-1' });

        // One entry still, now carrying the note: there is no row to PUT to yet
        expect(remainingQueue()).toEqual([
            queuedGame({ id: 'local-1', name: 'vs Rovers', notes: 'Won 3-1' })
        ]);
    });

    test('without a team there is nothing to send it to', async () => {
        const fresh = await loadSync();
        store['ayso_lineup_history'] = JSON.stringify([{ id: 'cloud-1', notes: '' }]);

        const result = await fresh.pushGameUpdate('cloud-1', { notes: 'Won' });

        expect(result.success).toBe(false);
        expect(calls).toEqual([]);
        // Still written locally: the coach was shown the note either way
        expect(JSON.parse(store['ayso_lineup_history'])[0].notes).toBe('Won');
    });
});

describe('pushGameDelete', () => {
    beforeEach(async () => {
        await signInWithTeam();
        store['ayso_lineup_history'] = JSON.stringify([
            { id: 'cloud-1', name: 'vs Rovers' },
            { id: 'cloud-2', name: 'vs Tigers' }
        ]);
    });

    test('removes it here and asks the server to remove it there', async () => {
        const result = await pushGameDelete('cloud-1');

        expect(result.success).toBe(true);
        // Addressed to the game, where the call used to quote the team
        expect(calls).toEqual(['push:deleteGame:cloud-1']);
        expect(JSON.parse(store['ayso_lineup_history'])).toEqual([
            { id: 'cloud-2', name: 'vs Tigers' }
        ]);
    });

    test('offline, the delete is queued so the game does not come back', async () => {
        globalThis.navigator = { onLine: false };

        const result = await pushGameDelete('cloud-1');

        expect(result).toEqual({ success: true, queued: true });
        expect(remainingQueue()[0]).toMatchObject({
            entityType: 'games', action: 'delete', data: { id: 'cloud-1' }
        });
    });

    test('a game the server never saw takes its queued creation with it', async () => {
        globalThis.navigator = { onLine: false };
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));

        await pushGameDelete('local-1');

        // Replaying the creation would have put it back, under an id no queued
        // delete could have quoted
        expect(remainingQueue()).toEqual([]);
        expect(calls).toEqual([]);
    });

    test('a game already gone from the server is not retried', async () => {
        gameDeleteResult = () => ({ success: false, status: 404, error: 'Game not found' });

        const result = await pushGameDelete('cloud-1');

        expect(result.success).toBe(true);
        expect(remainingQueue()).toEqual([]);
    });

    test('a delete the server failed on is queued for the next drain', async () => {
        gameDeleteResult = () => ({ success: false, status: 500, error: 'boom' });

        await pushGameDelete('cloud-1');

        expect(remainingQueue()[0]).toMatchObject({ action: 'delete', data: { id: 'cloud-1' } });
    });
});

/**
 * The app words its message from `queued`. Edits, deletes and settings left it
 * off a failed write they had in fact queued, so a coach was told "saved
 * locally only" about a change that was going to be sent.
 */
describe('a write that failed says whether it will be retried', () => {
    const PUSHES = [
        ['game edit', () => pushGameUpdate('cloud-1', { notes: 'x' }), (f) => { gameUpdateResult = f; }],
        ['game delete', () => pushGameDelete('cloud-1'), (f) => { gameDeleteResult = f; }],
        ['match edit', () => pushFixtureUpdate('fix-1', { gameTime: '9:00' }), (f) => { fixtureUpdateResult = f; }],
        ['match delete', () => pushFixtureDelete('fix-1'), (f) => { fixtureDeleteResult = f; }],
        ['settings', () => pushSettings({ ageDivision: '12U' }), (f) => { settingsResult = f; }]
    ];
    beforeEach(signInWithTeam);

    test.each(PUSHES)('%s: a server error is queued and says so', async (_, push, respond) => {
        respond(() => ({ success: false, status: 500, error: 'boom' }));
        expect(await push()).toMatchObject({ success: false, queued: true });
        expect(remainingQueue()).toHaveLength(1);
    });

    test.each(PUSHES)('%s: a dead connection is queued and says so', async (_, push, respond) => {
        respond(() => { throw new Error('Failed to fetch'); });
        expect(await push()).toMatchObject({ success: false, queued: true });
        expect(remainingQueue()).toHaveLength(1);
    });

    test.each(PUSHES)('%s: a refusal for lack of permission is not queued', async (_, push, respond) => {
        respond(() => ({ success: false, status: 403, error: 'Insufficient permissions' }));
        const result = await push();
        expect(result.success).toBe(false);
        expect(result.queued).toBeUndefined();
        expect(remainingQueue()).toEqual([]);
    });

    test.each(PUSHES.slice(0, 4))('%s: one already queued is dropped once refused', async (_, push, respond) => {
        globalThis.navigator = { onLine: false };
        await push();
        expect(remainingQueue()).toHaveLength(1);

        globalThis.navigator = { onLine: true };
        respond(() => ({ success: false, status: 403 }));
        await processQueue();
        expect(remainingQueue()).toEqual([]);
    });
});

describe('deleting a whole list at once', () => {
    beforeEach(async () => {
        await signInWithTeam();
        store['ayso_lineup_history'] = JSON.stringify([
            { id: 'cloud-1', name: 'vs Rovers' },
            { id: 'cloud-2', name: 'vs Tigers' },
            { id: 'cloud-3', name: 'saved by someone else' }
        ]);
        store['ayso_schedule_fixtures'] = JSON.stringify([
            { id: 'fix-1', opponent: 'Rovers' }, { id: 'fix-2', opponent: 'Tigers' }
        ]);
    });

    test('every game named is deleted on the server, and no other', async () => {
        const result = await pushGamesDelete(['cloud-1', 'cloud-2']);

        expect(result).toEqual({ success: true });
        expect(calls).toEqual(['push:deleteGame:cloud-1', 'push:deleteGame:cloud-2']);
        expect(remainingQueue()).toEqual([]);
        expect(JSON.parse(store['ayso_lineup_history']).map(g => g.id)).toEqual(['cloud-3']);
    });

    test('the schedule goes the same way', async () => {
        expect(await pushFixturesDelete(['fix-1', 'fix-2'])).toEqual({ success: true });
        expect(calls).toEqual(['push:deleteFixture:fix-1', 'push:deleteFixture:fix-2']);
        expect(JSON.parse(store['ayso_schedule_fixtures'])).toEqual([]);
    });

    test('all of them are queued before the first is sent', async () => {
        let queuedAtFirstSend = null;
        gameDeleteResult = () => {
            queuedAtFirstSend ??= remainingQueue().map(i => i.data.id);
            return { success: true };
        };
        await pushGamesDelete(['cloud-1', 'cloud-2']);
        expect(queuedAtFirstSend).toEqual(['cloud-1', 'cloud-2']);
    });

    test('one that fails stays queued while the rest go through', async () => {
        gameDeleteResult = (id) => (
            id === 'cloud-2' ? { success: false, status: 500 } : { success: true }
        );
        const result = await pushGamesDelete(['cloud-1', 'cloud-2']);

        expect(result).toMatchObject({ success: false, queued: true });
        expect(remainingQueue().map(i => i.data.id)).toEqual(['cloud-2']);
    });

    test('offline, they wait, and a creation never sent is simply dropped', async () => {
        globalThis.navigator = { onLine: false };
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Hawks' }));

        const result = await pushGamesDelete(['local-1', 'cloud-1']);

        expect(result).toEqual({ success: true, queued: true });
        expect(remainingQueue()).toHaveLength(1);
        expect(remainingQueue()[0]).toMatchObject({ action: 'delete', data: { id: 'cloud-1' } });
    });

    test('they are sent even when a drain was already under way', async () => {
        queueEntries(queuedGame({ id: 'local-9', name: 'vs Hawks' }));
        const drain = processQueue();

        const result = await pushGamesDelete(['cloud-1']);
        await drain;

        expect(result).toEqual({ success: true });
        expect(calls).toContain('push:deleteGame:cloud-1');
        expect(remainingQueue()).toEqual([]);
    });

    test('a delete a viewer may not make is not retried for good', async () => {
        gameDeleteResult = () => ({ success: false, status: 403 });
        await pushGamesDelete(['cloud-1']);
        expect(remainingQueue()).toEqual([]);
    });

    test('a failed import says it is queued, and a refused one does not', async () => {
        bulkFixturesResult = () => ({ success: false, status: 500 });
        expect((await pushFixturesBulk([{ id: 'n', opponent: 'X' }])).queued).toBe(true);
        bulkFixturesResult = () => ({ success: false, status: 400 });
        expect((await pushFixturesBulk([{ id: 'n', opponent: 'X' }])).queued).toBeUndefined();
    });
});

/**
 * A match added on the touchline.
 *
 * The schedule is held in state and written to localStorage on every change,
 * so a fixture created offline was never lost to the device. It was lost to
 * everyone else: the write just failed, and nothing remembered to try again.
 */
describe('pushFixture', () => {
    beforeEach(signInWithTeam);

    test('offline, the match is queued rather than dropped', async () => {
        globalThis.navigator = { onLine: false };

        const result = await pushFixture({ id: 'local-1', opponent: 'Rovers' });

        expect(result).toEqual({ success: true, queued: true });
        expect(calls).toEqual([]);
        expect(remainingQueue()).toEqual([
            expect.objectContaining({
                entityType: 'fixtures',
                action: 'save',
                data: { id: 'local-1', opponent: 'Rovers' }
            })
        ]);
    });

    test('online, it goes straight out', async () => {
        const result = await pushFixture({ id: 'local-1', opponent: 'Rovers' });

        expect(result.success).toBe(true);
        expect(result.data.id).toBe('cloud-fix-1');
        expect(calls).toEqual(['push:saveFixture:Rovers']);
        expect(remainingQueue()).toEqual([]);
    });

    test('the queued match reaches the server on the next drain', async () => {
        globalThis.navigator = { onLine: false };
        await pushFixture({ id: 'local-1', opponent: 'Rovers' });

        globalThis.navigator = { onLine: true };
        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(calls).toEqual(['push:saveFixture:Rovers']);
        expect(remainingQueue()).toEqual([]);
    });

    test('a refused match stays queued, like a roster or a game', async () => {
        fixtureResult = () => ({ success: false, error: 'Server error' });
        queueEntries(queuedFixture({ opponent: 'Rovers' }));

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(remainingQueue()).toHaveLength(1);
    });

    test('a match the server fails on is queued, since the pull replaces the schedule', async () => {
        fixtureResult = () => ({ success: false, status: 502, error: 'Bad gateway' });

        const result = await pushFixture({ id: 'local-1', opponent: 'Rovers' });

        expect(result).toMatchObject({ success: false, queued: true });
        expect(remainingQueue()).toEqual([
            expect.objectContaining({
                entityType: 'fixtures',
                action: 'save',
                data: { id: 'local-1', opponent: 'Rovers' }
            })
        ]);
    });

    test('a match whose request never lands is queued', async () => {
        fixtureResult = () => { throw new Error('Failed to fetch'); };

        const result = await pushFixture({ id: 'local-1', opponent: 'Rovers' });

        expect(result).toMatchObject({ success: false, queued: true });
        expect(remainingQueue()).toHaveLength(1);
    });

    test('a match the route will always refuse is neither queued nor kept by the drain', async () => {
        fixtureResult = () => ({ success: false, status: 400, error: 'Opponent name is required' });

        const result = await pushFixture({ id: 'local-1', opponent: '' });

        expect(result.queued).toBeUndefined();
        expect(remainingQueue()).toEqual([]);

        fixtureResult = () => ({ success: false, status: 403, error: 'Insufficient permissions' });
        queueEntries(queuedFixture({ id: 'local-2', opponent: 'Rovers' }));

        const drained = await processQueue();

        expect(drained.processed).toBe(1);
        expect(remainingQueue()).toEqual([]);
    });

    test('a failed match replays on the next drain and takes the server id', async () => {
        setLocalFixtures([{ id: 'local-1', opponent: 'Rovers' }]);
        fixtureResult = () => ({ success: false, status: 502, error: 'Bad gateway' });
        await pushFixture({ id: 'local-1', opponent: 'Rovers' });

        fixtureResult = (fixture) => ({ success: true, data: { ...fixture, id: 'cloud-fix-1' } });
        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(localFixtures().map(f => f.id)).toEqual(['cloud-fix-1']);
    });

    test('without a team there is nothing to push to', async () => {
        const { pushFixture: freshPushFixture } = await loadSync();

        const result = await freshPushFixture({ opponent: 'Rovers' });

        expect(result).toEqual({ success: false, error: 'No team selected' });
    });
});

/**
 * Bulk fixture syncing for calendar and schedule imports.
 *
 * An imported schedule typically contains 10-20 games. Rather than issuing
 * 10-20 sequential HTTP requests that could fail mid-way on patchy cellular,
 * pushFixturesBulk pushes the entire batch atomically, or queues it if offline.
 */
describe('pushFixturesBulk', () => {
    beforeEach(signInWithTeam);

    test('offline, matches are queued as bulk_save rather than dropped', async () => {
        globalThis.navigator = { onLine: false };

        const result = await pushFixturesBulk([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]);

        expect(result).toEqual({ success: true, queued: true });
        expect(calls).toEqual([]);
        expect(remainingQueue()).toEqual([
            expect.objectContaining({
                entityType: 'fixtures',
                action: 'bulk_save',
                data: [
                    { id: 'local-1', opponent: 'Rovers' },
                    { id: 'local-2', opponent: 'United' }
                ]
            })
        ]);
    });

    test('online, it pushes the whole batch in one call and adopts server ids', async () => {
        setLocalFixtures([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]);

        const result = await pushFixturesBulk([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]);

        expect(result.success).toBe(true);
        expect(result.data).toHaveLength(2);
        expect(calls).toEqual(['push:bulkImportFixtures:Rovers,United']);
        expect(remainingQueue()).toEqual([]);
        expect(localFixtures()).toEqual([
            expect.objectContaining({ id: 'cloud-bulk-1', opponent: 'Rovers' }),
            expect.objectContaining({ id: 'cloud-bulk-2', opponent: 'United' })
        ]);
    });

    /*
     * The schedule import is the one action in the app worth twenty minutes of
     * a volunteer's evening, and sync() replaces the local schedule with the
     * server's list outright. Queueing on navigator.onLine alone meant a batch
     * the server refused was written to the device and nowhere else — and the
     * next pull deleted the whole imported season.
     */
    test('a batch the server refuses is queued rather than lost', async () => {
        bulkFixturesResult = () => ({ success: false, status: 500, error: 'boom' });

        const result = await pushFixturesBulk([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]);

        expect(result).toMatchObject({ success: false });
        expect(remainingQueue()).toEqual([
            expect.objectContaining({
                entityType: 'fixtures',
                action: 'bulk_save',
                data: [
                    { id: 'local-1', opponent: 'Rovers' },
                    { id: 'local-2', opponent: 'United' }
                ]
            })
        ]);
    });

    test('a batch whose request never lands is queued rather than lost', async () => {
        bulkFixturesResult = () => { throw new Error('Failed to fetch'); };

        const result = await pushFixturesBulk([{ id: 'local-1', opponent: 'Rovers' }]);

        expect(result).toMatchObject({ success: false });
        expect(remainingQueue()).toEqual([
            expect.objectContaining({ entityType: 'fixtures', action: 'bulk_save' })
        ]);
    });

    test('a refusal that will never succeed is not parked in the queue', async () => {
        // 400 is the route's own validation — a batch over its limit, or a
        // fixture missing something it needs — and 403 is a viewer.
        bulkFixturesResult = () => ({ success: false, status: 400, error: 'Cannot import more than 200 fixtures at once' });

        await pushFixturesBulk([{ id: 'local-1', opponent: 'Rovers' }]);

        expect(remainingQueue()).toEqual([]);

        bulkFixturesResult = () => ({ success: false, status: 403, error: 'Insufficient permissions' });

        await pushFixturesBulk([{ id: 'local-1', opponent: 'Rovers' }]);

        expect(remainingQueue()).toEqual([]);
    });

    test('a refused batch reaches the team on the next drain', async () => {
        // The round trip the queueing is for: the season the coach imported
        // while the request was dying is the one the other coaches end up with.
        bulkFixturesResult = () => ({ success: false, status: 500, error: 'boom' });

        await pushFixturesBulk([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]);

        calls = [];
        bulkFixturesResult = (fixtures) => ({
            success: true,
            data: fixtures.map((f, i) => ({ ...f, id: `cloud-bulk-${i + 1}` }))
        });

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(calls).toEqual(['push:bulkImportFixtures:Rovers,United']);
        expect(remainingQueue()).toEqual([]);
    });

    test('the queued bulk import reaches the server on the next drain', async () => {
        setLocalFixtures([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]);

        globalThis.navigator = { onLine: false };
        await pushFixturesBulk([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]);

        globalThis.navigator = { onLine: true };
        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(calls).toEqual(['push:bulkImportFixtures:Rovers,United']);
        expect(remainingQueue()).toEqual([]);
        expect(localFixtures()).toEqual([
            expect.objectContaining({ id: 'cloud-bulk-1', opponent: 'Rovers' }),
            expect.objectContaining({ id: 'cloud-bulk-2', opponent: 'United' })
        ]);
    });

    test('a refused bulk import stays queued', async () => {
        bulkFixturesResult = () => ({ success: false, error: 'Server error' });
        queueEntries(queuedFixturesBulk([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]));

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(remainingQueue()).toHaveLength(1);
    });

    test('a batch the route will always refuse is dropped, not retried forever', async () => {
        // This branch was the only one in the drain that kept its dead ends, so
        // a batch over the route's limit — or one carrying a fixture that fails
        // validation — cost a guaranteed-failing request before every pull.
        bulkFixturesResult = () => ({ success: false, status: 400, error: 'Cannot import more than 200 fixtures at once' });
        queueEntries(queuedFixturesBulk([{ id: 'local-1', opponent: 'Rovers' }]));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(remainingQueue()).toEqual([]);
    });

    test('so is a batch from a coach who has since become a viewer', async () => {
        bulkFixturesResult = () => ({ success: false, status: 403, error: 'Insufficient permissions' });
        queueEntries(queuedFixturesBulk([{ id: 'local-1', opponent: 'Rovers' }]));

        await processQueue();

        expect(remainingQueue()).toEqual([]);
    });

    test('an offline edit to a bulk-imported fixture folds into the queued bulk_save', async () => {
        globalThis.navigator = { onLine: false };
        setLocalFixtures([
            { id: 'local-1', opponent: 'Rovers', gameTime: '09:00' },
            { id: 'local-2', opponent: 'United', gameTime: '10:30' }
        ]);

        await pushFixturesBulk([
            { id: 'local-1', opponent: 'Rovers', gameTime: '09:00' },
            { id: 'local-2', opponent: 'United', gameTime: '10:30' }
        ]);

        const updateResult = await pushFixtureUpdate('local-1', { gameTime: '11:00' });
        expect(updateResult).toEqual({ success: true, queued: true });

        const queue = remainingQueue();
        expect(queue).toHaveLength(1);
        expect(queue[0].data[0].gameTime).toBe('11:00');
    });

    test('an offline delete of a bulk-imported fixture drops it from the queued bulk_save', async () => {
        globalThis.navigator = { onLine: false };
        setLocalFixtures([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]);

        await pushFixturesBulk([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]);

        const deleteResult = await pushFixtureDelete('local-1');
        expect(deleteResult).toEqual({ success: true, queued: false });

        const queue = remainingQueue();
        expect(queue).toHaveLength(1);
        expect(queue[0].data).toEqual([{ id: 'local-2', opponent: 'United' }]);
    });

    test('without a team there is nothing to push to', async () => {
        const { pushFixturesBulk: freshPushBulk } = await loadSync();

        const result = await freshPushBulk([{ opponent: 'Rovers' }]);

        expect(result).toEqual({ success: false, error: 'No team selected' });
    });

    test('empty array returns success immediately', async () => {
        const result = await pushFixturesBulk([]);
        expect(result).toEqual({ success: true, data: [] });
        expect(calls).toEqual([]);
    });
});

/**
 * Rescheduling and cancelling a match.
 *
 * Both used to go straight to the API inside a catch that only logged, so with
 * no signal the coach was told the match had moved and no one else ever heard.
 * The delete was worse than lost: sync() now replaces the local schedule with
 * the server's, so a cancellation that never landed is handed back at the next
 * pull.
 */
describe('pushFixtureUpdate', () => {
    beforeEach(async () => {
        await signInWithTeam();
        setLocalFixtures([{ id: 'cloud-fix-1', opponent: 'Rovers', gameTime: '09:00' }]);
    });

    test('writes the edit locally and sends it', async () => {
        const result = await pushFixtureUpdate('cloud-fix-1', { gameTime: '11:30' });

        expect(result.success).toBe(true);
        expect(calls).toEqual(['push:updateFixture:cloud-fix-1']);
        expect(localFixtures()[0].gameTime).toBe('11:30');
    });

    test('offline, the edit is kept locally and queued', async () => {
        globalThis.navigator = { onLine: false };

        const result = await pushFixtureUpdate('cloud-fix-1', { gameTime: '11:30' });

        expect(result).toEqual({ success: true, queued: true });
        expect(calls).toEqual([]);
        expect(localFixtures()[0].gameTime).toBe('11:30');
        expect(remainingQueue()[0]).toMatchObject({
            entityType: 'fixtures',
            action: 'update',
            data: { id: 'cloud-fix-1', updates: { gameTime: '11:30' } }
        });
    });

    test('an edit the server refuses is queued rather than lost', async () => {
        fixtureUpdateResult = () => ({ success: false, error: 'nope' });

        await pushFixtureUpdate('cloud-fix-1', { gameTime: '11:30' });

        expect(remainingQueue()[0]).toMatchObject({
            entityType: 'fixtures', action: 'update', data: { id: 'cloud-fix-1' }
        });
    });

    test('an edit to a match still queued for creation goes into that entry', async () => {
        // There is no row to PUT to yet: the server has never seen this match
        globalThis.navigator = { onLine: false };
        queueEntries(queuedFixture({ id: 'local-1', opponent: 'Rovers', gameTime: '09:00' }));

        const result = await pushFixtureUpdate('local-1', { gameTime: '11:30' });

        expect(result).toEqual({ success: true, queued: true });
        expect(remainingQueue()).toHaveLength(1);
        expect(remainingQueue()[0]).toMatchObject({
            action: 'save',
            data: { id: 'local-1', opponent: 'Rovers', gameTime: '11:30' }
        });
    });

    test('without a team there is nothing to send it to', async () => {
        const { pushFixtureUpdate: freshUpdate } = await loadSync();

        const result = await freshUpdate('cloud-fix-1', { gameTime: '11:30' });

        expect(result).toEqual({ success: false, error: 'No team selected' });
    });
});

describe('pushFixturesUpdate', () => {
    const updates = { gameTime: '18:00' };
    beforeEach(async () => {
        await signInWithTeam();
        setLocalFixtures([{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }]);
    });

    test('goes as one request, and changes only those named', async () => {
        expect((await pushFixturesUpdate(['p-1', 'p-2'], updates)).success).toBe(true);
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatch(/^push:bulkUpdateFixtures:.*:p-1,p-2:{"gameTime":"18:00"}$/);
        expect(localFixtures()).toEqual([{ id: 'p-1', ...updates }, { id: 'p-2', ...updates }, { id: 'p-3' }]);
    });

    test('a failure is queued as one entry, and the drain sends it once', async () => {
        fixtureUpdateResult = () => ({ success: false, status: 500 });
        expect(await pushFixturesUpdate(['p-1', 'p-2'], updates)).toMatchObject({ queued: true });
        expect(remainingQueue()).toHaveLength(1);
        await processQueue();
        expect(remainingQueue()).toHaveLength(1);

        fixtureUpdateResult = () => ({ success: true });
        calls = [];
        await processQueue();
        expect(calls).toHaveLength(1);
        expect(remainingQueue()).toEqual([]);
    });

    test('a refusal is not queued', async () => {
        fixtureUpdateResult = () => ({ success: false, status: 403 });
        expect((await pushFixturesUpdate(['p-1'], updates)).queued).toBeUndefined();
        expect(remainingQueue()).toEqual([]);
    });

    test('practices not yet created take it with them', async () => {
        globalThis.navigator = { onLine: false };
        queueEntries(queuedFixturesBulk([{ id: 'p-1' }, { id: 'p-2' }]));
        expect(await pushFixturesUpdate(['p-1', 'p-2', 'p-3'], updates)).toEqual({ success: true, queued: true });
        const [creation, edit] = remainingQueue();
        expect(creation.data).toEqual([{ id: 'p-1', ...updates }, { id: 'p-2', ...updates }]);
        expect(edit).toMatchObject({ action: 'bulk_update', data: { ids: ['p-3'], updates } });
    });
});

describe('pushFixtureDelete', () => {
    beforeEach(async () => {
        await signInWithTeam();
        setLocalFixtures([
            { id: 'cloud-fix-1', opponent: 'Rovers' },
            { id: 'cloud-fix-2', opponent: 'City' }
        ]);
    });

    test('removes it here and asks the server to remove it there', async () => {
        const result = await pushFixtureDelete('cloud-fix-1');

        expect(result).toEqual({ success: true });
        expect(calls).toEqual(['push:deleteFixture:cloud-fix-1']);
        expect(localFixtures().map(f => f.id)).toEqual(['cloud-fix-2']);
    });

    test('offline, the delete is queued so the match does not come back', async () => {
        globalThis.navigator = { onLine: false };

        const result = await pushFixtureDelete('cloud-fix-1');

        expect(result).toEqual({ success: true, queued: true });
        expect(localFixtures().map(f => f.id)).toEqual(['cloud-fix-2']);
        expect(remainingQueue()[0]).toMatchObject({
            entityType: 'fixtures', action: 'delete', data: { id: 'cloud-fix-1' }
        });
    });

    test('a match the server never saw takes its queued creation with it', async () => {
        globalThis.navigator = { onLine: false };
        queueEntries(queuedFixture({ id: 'local-1', opponent: 'Wanderers' }));

        const result = await pushFixtureDelete('local-1');

        expect(result).toEqual({ success: true, queued: false });
        expect(remainingQueue()).toEqual([]);
    });

    test('a match already gone from the server is not retried', async () => {
        fixtureDeleteResult = () => ({ success: false, status: 404, error: 'Fixture not found' });

        const result = await pushFixtureDelete('cloud-fix-1');

        expect(result.success).toBe(true);
        expect(remainingQueue()).toEqual([]);
    });

    test('a delete the server failed on is queued for the next drain', async () => {
        fixtureDeleteResult = () => ({ success: false, status: 500, error: 'boom' });

        await pushFixtureDelete('cloud-fix-1');

        expect(remainingQueue()[0]).toMatchObject({
            entityType: 'fixtures', action: 'delete', data: { id: 'cloud-fix-1' }
        });
    });
});

describe('processQueue and schedule edits', () => {
    beforeEach(signInWithTeam);

    test('replays a queued edit', async () => {
        queueEntries(queuedFixtureUpdate('cloud-fix-1', { gameTime: '11:30' }));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(calls).toEqual(['push:updateFixture:cloud-fix-1']);
        expect(remainingQueue()).toEqual([]);
    });

    test('replays a queued delete', async () => {
        queueEntries(queuedFixtureDelete('cloud-fix-1'));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(calls).toEqual(['push:deleteFixture:cloud-fix-1']);
        expect(remainingQueue()).toEqual([]);
    });

    test('drops an edit to a match that has since been deleted', async () => {
        fixtureUpdateResult = () => ({ success: false, status: 404, error: 'Fixture not found' });
        queueEntries(queuedFixtureUpdate('cloud-fix-1', { gameTime: '11:30' }));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(remainingQueue()).toEqual([]);
    });

    test('keeps an edit the server failed on', async () => {
        fixtureUpdateResult = () => ({ success: false, status: 500, error: 'boom' });
        queueEntries(queuedFixtureUpdate('cloud-fix-1', { gameTime: '11:30' }));

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(remainingQueue()).toHaveLength(1);
    });

    test('a replayed creation leaves the local match holding the server id', async () => {
        // Without this the next edit or delete quotes 'local-1', which the
        // server 404s — and the pull hands the match straight back
        setLocalFixtures([{ id: 'local-1', opponent: 'Rovers' }]);
        queueEntries(queuedFixture({ id: 'local-1', opponent: 'Rovers' }));

        await processQueue();

        expect(localFixtures()).toEqual([{ id: 'cloud-fix-1', opponent: 'Rovers' }]);
    });
});

/**
 * The schedule on the wire.
 *
 * It used to be fetched only when the team was switched, and adopted only when
 * the server had at least one match — so a match another coach deleted never
 * went away here, and one they added did not arrive until the coach happened
 * to switch teams and back.
 */
describe('sync and the schedule', () => {
    beforeEach(signInWithTeam);

    test('the server list replaces the local one', async () => {
        setLocalFixtures([{ id: 'cloud-fix-1', opponent: 'Rovers', gameTime: '09:00' }]);
        serverFixtures = () => ({
            success: true,
            data: [{ id: 'cloud-fix-1', opponent: 'Rovers', gameTime: '11:30' }]
        });

        const result = await sync();

        expect(result.fixtures).toEqual([{ id: 'cloud-fix-1', opponent: 'Rovers', gameTime: '11:30' }]);
        expect(localFixtures()[0].gameTime).toBe('11:30');
    });

    test('a match deleted elsewhere goes away here, even as the last one', async () => {
        setLocalFixtures([{ id: 'cloud-fix-1', opponent: 'Rovers' }]);
        serverFixtures = () => ({ success: true, data: [] });

        await sync();

        expect(localFixtures()).toEqual([]);
    });

    test('a schedule the server could not give up leaves the local one alone', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        setLocalFixtures([{ id: 'cloud-fix-1', opponent: 'Rovers' }]);
        serverFixtures = () => ({ success: false, error: 'boom' });

        const result = await sync();

        // The roster and the history are what the app is for: they still synced
        expect(result.success).toBe(true);
        expect(result.fixtures).toBeUndefined();
        expect(localFixtures()).toEqual([{ id: 'cloud-fix-1', opponent: 'Rovers' }]);
        warn.mockRestore();
    });

    test('a pull tells its listeners local storage is the newer copy', async () => {
        // How the app knows to read the schedule back; a push reports SYNCED
        // too, and re-reading on one of those would race the state being pushed
        const seen = [];
        const { initSync: freshInit } = await loadSync();
        await freshInit((status, meta) => seen.push([status, meta?.pulled]));

        expect(seen).toContainEqual(['synced', true]);
        expect(seen).not.toContainEqual(['syncing', true]);
    });
});

/**
 * The schedule a coach built before they ever signed in.
 *
 * sync() replaces the local schedule with the server's, so a season planned
 * offline would be pulled out from under them on the first sync if the
 * migration did not send it up first.
 */
describe('migrating the schedule on first sign-in', () => {
    beforeEach(() => {
        globalThis.localStorage = { getItem: () => null, setItem: () => {} };
    });

    test('the local schedule is uploaded before the first pull', async () => {
        setLocalFixtures([
            { id: 'local-1', opponent: 'Rovers', gameDate: '2026-09-12' }
        ]);

        await initSync();

        expect(calls).toContain('push:bulkImportFixtures:Rovers');
        expect(calls.indexOf('push:bulkImportFixtures:Rovers'))
            .toBeLessThan(calls.indexOf('pull:getFixtures'));
    });

    test('a match the server would refuse does not cost the coach the rest', async () => {
        // The bulk route rejects the whole batch over one bad row
        setLocalFixtures([
            { id: 'local-1', opponent: '', gameDate: '2026-09-12' },
            { id: 'local-2', opponent: 'Rovers', gameDate: '2026-09-19' },
            { id: 'local-3', opponent: 'City', gameDate: 'some evening' }
        ]);

        await initSync();

        expect(calls).toContain('push:bulkImportFixtures:Rovers');
    });
});

/**
 * How the team plays: the division, the field size, the formation.
 *
 * It lived in this device's localStorage and nowhere else, so a coach who set
 * up 12U on the laptop and opened the app on their phone at the field was
 * handed 10U and a 7v7 formation, and the assistant coach never saw either.
 */
describe('pushSettings', () => {
    const NINE_A_SIDE = { ageDivision: '12U', fieldPlayers: 9, formation: '3-2-3', quarters: 4, keeperPlaysThree: false, lineupStrategy: 'balanced', evaluation: { coachName: '', assistantCoach: '', division: '', gender: 'Boys' } };

    test('the device keeps the change whether or not the server hears about it', async () => {
        await signInWithTeam();
        globalThis.navigator.onLine = false;

        await pushSettings(NINE_A_SIDE);

        expect(localSettings()).toMatchObject({ ageDivision: '12U', formation: '3-2-3' });
    });

    test('with a signal it reaches the team', async () => {
        await signInWithTeam();

        await pushSettings(NINE_A_SIDE);

        expect(settingsWrites).toEqual([{ teamId: 'team-1', settings: NINE_A_SIDE }]);
    });

    test('with none it is queued rather than lost', async () => {
        await signInWithTeam();
        globalThis.navigator.onLine = false;

        const result = await pushSettings(NINE_A_SIDE);

        expect(result).toMatchObject({ success: true, queued: true });
        expect(settingsWrites).toEqual([]);
        expect(remainingQueue()).toEqual([
            expect.objectContaining({ entityType: 'settings', teamId: 'team-1' })
        ]);
    });

    test('what is queued is what will actually play', async () => {
        // 4-4-2 needs eleven. Storing what the coach tapped and normalizing on
        // the way out would hand the other coaches a formation they cannot use.
        await signInWithTeam();
        globalThis.navigator.onLine = false;

        await pushSettings({ ageDivision: '12U', fieldPlayers: 9, formation: '4-4-2' });

        expect(remainingQueue()[0].data).toMatchObject({ fieldPlayers: 9, formation: '3-3-2' });
    });

    test('five taps at the field are one write, not five', async () => {
        await signInWithTeam();
        globalThis.navigator.onLine = false;

        await pushSettings({ ...NINE_A_SIDE, formation: '3-2-3' });
        await pushSettings({ ...NINE_A_SIDE, formation: '3-3-2' });
        await pushSettings({ ...NINE_A_SIDE, formation: '2-3-3' });

        expect(remainingQueue()).toHaveLength(1);
        expect(remainingQueue()[0].data.formation).toBe('2-3-3');
    });

    test('a queued change to one team does not swallow another team\'s', async () => {
        await signInWithTeam();
        globalThis.navigator.onLine = false;
        queueEntries(queuedSettings({ ageDivision: '14U' }, 'team-2'));

        await pushSettings(NINE_A_SIDE);

        expect(remainingQueue().map(e => e.teamId).sort()).toEqual(['team-1', 'team-2']);
    });

    /*
     * A phone at a field has a bar of LTE, so navigator.onLine is true and the
     * request goes out and dies anyway. Only the offline branch queued, so the
     * change was written to the device and to nowhere else — and sync()
     * replaces local settings with the server's copy outright, so the next pull
     * handed the formation back the way it was. The coach had been looking at
     * the new one the whole time.
     */
    test('a change the server refuses is queued rather than lost', async () => {
        await signInWithTeam();
        settingsResult = () => ({ success: false, status: 500, error: 'boom' });

        const result = await pushSettings(NINE_A_SIDE);

        expect(result).toMatchObject({ success: false });
        expect(remainingQueue()).toEqual([
            expect.objectContaining({ entityType: 'settings', teamId: 'team-1' })
        ]);
        expect(remainingQueue()[0].data).toMatchObject({ formation: '3-2-3' });
    });

    test('a request that never lands is queued rather than lost', async () => {
        await signInWithTeam();
        settingsResult = () => { throw new Error('Failed to fetch'); };

        const result = await pushSettings(NINE_A_SIDE);

        expect(result).toMatchObject({ success: false });
        expect(remainingQueue()).toEqual([
            expect.objectContaining({ entityType: 'settings', teamId: 'team-1' })
        ]);
    });

    test('a refusal that will never succeed is not parked in the queue', async () => {
        // 403 is a viewer and 404 a team that has been deleted. The drain
        // counts both as done, so queueing them only parks an entry to drop.
        await signInWithTeam();
        settingsResult = () => ({ success: false, status: 403, error: 'Forbidden' });

        await pushSettings(NINE_A_SIDE);

        expect(remainingQueue()).toEqual([]);

        settingsResult = () => ({ success: false, status: 404, error: 'No such team' });

        await pushSettings(NINE_A_SIDE);

        expect(remainingQueue()).toEqual([]);
    });

    test('a failed write still folds to one entry per team', async () => {
        await signInWithTeam();
        settingsResult = () => ({ success: false, status: 500, error: 'boom' });

        await pushSettings({ ...NINE_A_SIDE, formation: '3-2-3' });
        await pushSettings({ ...NINE_A_SIDE, formation: '3-3-2' });
        await pushSettings({ ...NINE_A_SIDE, formation: '2-3-3' });

        expect(remainingQueue()).toHaveLength(1);
        expect(remainingQueue()[0].data.formation).toBe('2-3-3');
    });

    test('what a failed write queues is what the coach was shown', async () => {
        // Same rule as the offline branch: 4-4-2 needs eleven, and storing what
        // was tapped rather than what will play would hand the other coaches a
        // formation they cannot field.
        await signInWithTeam();
        settingsResult = () => ({ success: false, status: 500, error: 'boom' });

        await pushSettings({ ageDivision: '12U', fieldPlayers: 9, formation: '4-4-2' });

        expect(remainingQueue()[0].data).toMatchObject({ fieldPlayers: 9, formation: '3-3-2' });
        expect(localSettings()).toMatchObject({ fieldPlayers: 9, formation: '3-3-2' });
    });
});

describe('processQueue and how the team plays', () => {
    test('a queued change replays to the server', async () => {
        await signInWithTeam();
        queueEntries(queuedSettings({ ageDivision: '12U', fieldPlayers: 9 }, 'team-1'));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(settingsWrites[0].teamId).toBe('team-1');
        expect(remainingQueue()).toEqual([]);
    });

    test('it goes to the team it was made against, not the one open now', async () => {
        // Every team always has settings, so a replay addressed to whichever
        // team happens to be selected would not fail — it would quietly hand
        // one side the other's formation.
        await signInWithTeam();
        queueEntries(queuedSettings({ ageDivision: '14U' }, 'team-9'));

        await processQueue();

        expect(settingsWrites[0].teamId).toBe('team-9');
    });

    test('an entry from a build that stamped no team still replays', async () => {
        await signInWithTeam();
        queueEntries({ entityType: 'settings', action: 'update', data: { ageDivision: '12U' }, timestamp: 4 });

        await processQueue();

        expect(settingsWrites[0].teamId).toBe('team-1');
    });

    test('a viewer\'s change is dropped rather than retried at every drain', async () => {
        await signInWithTeam();
        settingsResult = () => ({ success: false, status: 403, error: 'Insufficient permissions' });
        queueEntries(queuedSettings({ ageDivision: '12U' }, 'team-1'));

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(remainingQueue()).toEqual([]);
    });

    test('so is a change to a team that has since been deleted', async () => {
        await signInWithTeam();
        settingsResult = () => ({ success: false, status: 404, error: 'Team not found' });
        queueEntries(queuedSettings({ ageDivision: '12U' }, 'team-1'));

        await processQueue();

        expect(remainingQueue()).toEqual([]);
    });

    test('a server that failed is tried again', async () => {
        await signInWithTeam();
        settingsResult = () => ({ success: false, status: 500, error: 'Internal server error' });
        queueEntries(queuedSettings({ ageDivision: '12U' }, 'team-1'));

        const result = await processQueue();

        expect(result.processed).toBe(0);
        expect(remainingQueue()).toHaveLength(1);
    });

    test('a change the server refused reaches the team on the next drain', async () => {
        // The whole round trip the failed write is queued for: the formation
        // the coach tapped while the request was dying is the one the other
        // coaches end up with.
        await signInWithTeam();
        settingsResult = () => ({ success: false, status: 500, error: 'boom' });

        await pushSettings({ ageDivision: '12U', fieldPlayers: 9, formation: '3-2-3', quarters: 4 });

        settingsWrites = [];
        settingsResult = (settings) => ({ success: true, data: settings });

        const result = await processQueue();

        expect(result.processed).toBe(1);
        expect(settingsWrites).toEqual([
            { teamId: 'team-1', settings: expect.objectContaining({ formation: '3-2-3' }) }
        ]);
        expect(remainingQueue()).toEqual([]);
    });
});

describe('sync and how the team plays', () => {
    test('the team\'s settings replace this device\'s', async () => {
        await signInWithTeam();
        store['ayso_settings'] = JSON.stringify({ ageDivision: '10U', fieldPlayers: 7, formation: '2-3-1' });
        serverSettings = () => ({
            success: true,
            data: { ageDivision: '12U', fieldPlayers: 9, formation: '3-2-3', quarters: 4, keeperPlaysThree: true }
        });

        await sync();

        expect(localSettings()).toEqual({
            ageDivision: '12U', fieldPlayers: 9, formation: '3-2-3', quarters: 4, keeperPlaysThree: true, lineupStrategy: 'balanced',
            evaluation: { coachName: '', assistantCoach: '', division: '', gender: 'Boys' }
        });
    });

    test('what another coach\'s custom formation is stored as is something this device can field', async () => {
        await signInWithTeam();
        serverSettings = () => ({
            success: true,
            data: { ageDivision: '10U', fieldPlayers: 7, formation: 'Their Diamond' }
        });

        await sync();

        expect(localSettings().formation).toBe('2-3-1');
    });

    test('a settings pull that fails leaves the device set up as it was', async () => {
        await signInWithTeam();
        store['ayso_settings'] = JSON.stringify({ ageDivision: '12U', fieldPlayers: 9, formation: '3-2-3' });
        serverSettings = () => ({ success: false, error: 'Internal server error' });

        const result = await sync();

        // The roster and the season history are what the app is for; refusing
        // to sync them because the settings 500'd is the worse trade.
        expect(result.success).toBe(true);
        expect(localSettings()).toMatchObject({ ageDivision: '12U', formation: '3-2-3' });
    });
});

/**
 * The way a coach had the app set up before they ever signed in.
 *
 * Same story as the schedule: the pull is authoritative, so a 12U side set up
 * offline would be handed straight back as 10U.
 */
describe('migrating the settings on first sign-in', () => {
    beforeEach(() => {
        globalThis.localStorage = { getItem: () => null, setItem: () => {} };
    });

    test('settings the coach moved are uploaded before the first pull', async () => {
        store['ayso_settings'] = JSON.stringify({
            ageDivision: '12U', fieldPlayers: 9, formation: '3-2-3', quarters: 4
        });

        await initSync();

        expect(settingsWrites[0]).toMatchObject({
            settings: { ageDivision: '12U', fieldPlayers: 9, formation: '3-2-3' }
        });
        expect(calls.indexOf('push:saveTeamSettings:team-1'))
            .toBeLessThan(calls.indexOf('pull:getTeamSettings'));
    });

    test('a device still on the defaults uploads nothing', async () => {
        // A roster, so the migration runs rather than finding nothing to do.
        store['ayso_players'] = JSON.stringify([{ name: 'Maya', number: 7 }]);
        store['ayso_settings'] = JSON.stringify({
            ageDivision: '10U', fieldPlayers: 7, formation: '2-3-1', quarters: 4
        });

        await initSync();

        expect(settingsWrites).toEqual([]);
    });
});

/**
 * Which team a queued write reaches.
 *
 * The drain used to send every create to whichever team was open when it ran,
 * and a team switch pulled without draining at all. So a game saved to one
 * side on a bar of LTE and replayed after switching landed in the other, and
 * one still queued for the side being switched to was missing from the pull.
 */
describe('the queue and a team switch', () => {
    beforeEach(signInWithTeam);

    test('an entry records the team that was open when it was made', async () => {
        globalThis.navigator = { onLine: false };

        await pushGame({ id: 'local-1', name: 'vs Rovers' });
        await pushFixture({ id: 'local-f', opponent: 'United' });
        await pushPlayers([{ name: 'Ana' }]);

        expect(remainingQueue().map(item => item.teamId)).toEqual(['team-1', 'team-1', 'team-1']);
    });

    test('a create queued for one team reaches that team after a switch', async () => {
        globalThis.navigator = { onLine: false };
        await pushGame({ id: 'local-1', name: 'vs Rovers' });
        await pushFixture({ id: 'local-f', opponent: 'United' });

        globalThis.navigator = { onLine: true };
        await setCurrentTeam('team-2');

        expect(writeTeams).toEqual(['game:team-1', 'fixture:team-1']);
        expect(remainingQueue()).toEqual([]);
    });

    test('a switch sends the queue before it pulls', async () => {
        queueEntries({ ...queuedGame({ id: 'local-1', name: 'vs Rovers' }), teamId: 'team-2' });

        await setCurrentTeam('team-2');

        expect(calls.indexOf('push:saveGame:vs Rovers'))
            .toBeLessThan(calls.indexOf('pull:getGames'));
        expect(writeTeams).toEqual(['game:team-2']);
    });

    test('an entry from a build that stamped no team goes to the open one', async () => {
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));

        await processQueue();

        expect(writeTeams).toEqual(['game:team-1']);
    });

    test('a roster replayed to another team does not become this device\'s roster', async () => {
        // team-1 is open; the entry was made while team-2 was
        queueEntries({ ...queuedRoster([{ name: 'Other Team Player' }], { expectedVersion: 3 }), teamId: 'team-2' });
        rosterResult = (players) => ({ success: true, data: players, version: 7 });
        store['ayso_players'] = JSON.stringify([{ name: 'Open Team Player' }]);

        await processQueue();

        expect(writeTeams).toEqual(['roster:team-2']);
        expect(JSON.parse(store['ayso_players'])).toEqual([{ name: 'Open Team Player' }]);

        // Nor is team-2's version what the open team's next write claims
        await pushPlayers([{ name: 'Open Team Player' }, { name: 'New' }]);
        expect(rosterWrites[1].expectedVersion).not.toBe(7);
    });
});

describe('processQueue run twice at once', () => {
    beforeEach(signInWithTeam);

    test('sends each entry once', async () => {
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));

        await Promise.all([processQueue(), processQueue()]);

        expect(calls).toEqual(['push:saveGame:vs Rovers']);
        expect(remainingQueue()).toEqual([]);
    });

    test('keeps a write queued while it was sending', async () => {
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));
        gameResult = async (game) => {
            if (game.name === 'vs Rovers') {
                // A save made at the same moment, on no signal
                globalThis.navigator = { onLine: false };
                await pushGame({ id: 'local-2', name: 'vs United' });
                globalThis.navigator = { onLine: true };
            }
            return { success: true, data: { ...game, id: `cloud-${game.id}` } };
        };

        await processQueue();

        // The drain wrote back what was left of the queue it had read, and the
        // save queued in the meantime was not in it
        expect(remainingQueue()).toEqual([
            expect.objectContaining({ entityType: 'games', action: 'save', data: { id: 'local-2', name: 'vs United' } })
        ]);
    });

    test('keeps an entry it failed on in the form a push left it', async () => {
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));
        gameResult = async () => {
            // Notes added to the game while its creation was being sent
            globalThis.navigator = { onLine: false };
            await pushGameUpdate('local-1', { notes: 'Won 3-1' });
            globalThis.navigator = { onLine: true };
            return { success: false, status: 500, error: 'boom' };
        };

        await processQueue();

        expect(remainingQueue()).toEqual([
            expect.objectContaining({ data: { id: 'local-1', name: 'vs Rovers', notes: 'Won 3-1' } })
        ]);
    });
});

/**
 * A push folds an edit into a creation that is still queued, and drops the
 * creation when the record is deleted — there is no row to address yet. Once
 * the drain has picked the creation up there is, or is about to be: an edit
 * folded in then went nowhere, and a deleted game had already been created,
 * so the next pull brought it back.
 */
describe('a creation changed while the drain is sending it', () => {
    beforeEach(signInWithTeam);

    test('an edit made meanwhile reaches the server, in the same drain', async () => {
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));
        let edits = [];
        gameUpdateResult = (gameId, updates) => { edits.push({ gameId, updates }); return { success: true }; };
        gameResult = async (game) => {
            globalThis.navigator = { onLine: false };
            await pushGameUpdate('local-1', { notes: 'Won 3-1' });
            globalThis.navigator = { onLine: true };
            return { success: true, data: { ...game, id: 'cloud-1' } };
        };

        await processQueue();

        expect(edits).toEqual([{ gameId: 'cloud-1', updates: { notes: 'Won 3-1' } }]);
        expect(remainingQueue()).toEqual([]);
    });

    test('a delete made meanwhile removes what was just created', async () => {
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));
        gameResult = async (game) => {
            globalThis.navigator = { onLine: false };
            await pushGameDelete('local-1');
            globalThis.navigator = { onLine: true };
            return { success: true, data: { ...game, id: 'cloud-1' } };
        };

        await processQueue();

        expect(calls).toEqual(['push:saveGame:vs Rovers', 'push:deleteGame:cloud-1']);
        expect(remainingQueue()).toEqual([]);
    });

    test('an edit to one match of an imported batch goes to that match', async () => {
        queueEntries(queuedFixturesBulk([
            { id: 'local-1', opponent: 'Rovers' },
            { id: 'local-2', opponent: 'United' }
        ]));
        let edits = [];
        fixtureUpdateResult = (fixtureId, updates) => { edits.push({ fixtureId, updates }); return { success: true }; };
        bulkFixturesResult = async (fixtures) => {
            globalThis.navigator = { onLine: false };
            await pushFixtureUpdate('local-2', { location: 'Kaha Park' });
            globalThis.navigator = { onLine: true };
            return { success: true, data: fixtures.map((f, i) => ({ ...f, id: `cloud-bulk-${i + 1}` })) };
        };

        await processQueue();

        expect(edits).toEqual([{ fixtureId: 'cloud-bulk-2', updates: { location: 'Kaha Park' } }]);
        expect(remainingQueue()).toEqual([]);
    });

    test('a creation nobody touched leaves nothing behind', async () => {
        queueEntries(queuedGame({ id: 'local-1', name: 'vs Rovers' }));

        await processQueue();

        expect(calls).toEqual(['push:saveGame:vs Rovers']);
        expect(remainingQueue()).toEqual([]);
    });
});
