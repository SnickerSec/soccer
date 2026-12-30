/**
 * The team hub against a real PostgreSQL: who may see what, chat, sign-ups,
 * the family link, and reminders.
 */

import { describe, test, expect, beforeAll, beforeEach, afterAll } from '@jest/globals';
import request from 'supertest';
import {
    hasDb, pool, applySchema, truncateAll, seedUser, seedTeam, addMember,
    hubRoutes, fixtureRoutes, inviteRoutes, playerRoutes, gameRoutes, settingsRoutes, teamRoutes, calendarRoutes
} from './helpers/db.js';
import { buildApp } from '../helpers/test-app.js';

const { sendDueReminders, notifyBackedOut, notifyEventChange, notifyEventChanges } = hasDb ? await import('../../server/reminders.js') : {};
const { notifyTeam } = hasDb ? await import('../../server/push.js') : {};

const suite = hasDb ? describe : describe.skip;

suite('team hub', () => {
    let coach; let mom; let dad; let team;
    const as = (user, routes = hubRoutes) => request(buildApp(routes, user));

    beforeAll(applySchema);
    beforeEach(async () => {
        await truncateAll();
        coach = await seedUser('coach@example.com');
        mom = await seedUser('mom@example.com');
        dad = await seedUser('dad@example.com');
        team = await seedTeam(coach);
        await addMember(team, mom, 'family');
        await addMember(team, dad, 'family');
    });
    afterAll(() => pool.end());

    async function addEvent(fields = {}) {
        const event = {
            game_date: '2026-09-12', game_time: '14:00', opponent: 'Strikers', location: 'Field 2',
            event_type: 'game', status: 'upcoming', snack_parent: '', snack_user_id: null, ...fields
        };
        const cols = Object.keys(event);
        const { rows } = await pool.query(
            `INSERT INTO fixtures (team_id, ${cols.join(', ')})
             VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING *`,
            [team.id, ...Object.values(event)]
        );
        return rows[0];
    }

    describe('what a family can reach', () => {
        test('nothing that describes a player', async () => {
            expect((await as(mom, playerRoutes).get(`/api/teams/${team.id}/players`)).status).toBe(403);
            expect((await as(mom, gameRoutes).get(`/api/teams/${team.id}/games`)).status).toBe(403);
            expect((await as(mom, settingsRoutes).get(`/api/teams/${team.id}/settings`)).status).toBe(403);
            expect((await as(mom, teamRoutes).get(`/api/teams/${team.id}/members`)).status).toBe(403);
        });

        test('the schedule, but not changes to it', async () => {
            const event = await addEvent();
            const list = await as(mom, fixtureRoutes).get(`/api/teams/${team.id}/fixtures`);
            expect(list.body.data).toHaveLength(1);
            expect((await as(mom, fixtureRoutes).put(`/api/fixtures/${event.id}`).send({ location: 'x' })).status).toBe(403);
            expect((await as(mom, fixtureRoutes).delete(`/api/fixtures/${event.id}`)).status).toBe(403);
        });

        test('no other team, and no coach controls', async () => {
            const other = await seedTeam(coach, 'Lions');
            for (const path of ['hub', 'messages', 'replies', 'stream', 'fixtures']) {
                const routes = path === 'fixtures' ? fixtureRoutes : hubRoutes;
                expect((await as(mom, routes).get(`/api/teams/${other.id}/${path}`)).status).toBe(403);
            }
            expect((await as(mom).post(`/api/teams/${team.id}/family-link`).send({})).status).toBe(403);
            expect((await as(mom).put(`/api/teams/${team.id}/hub/reminders`).send({ remindersEnabled: false })).status).toBe(403);
        });

        test('the way out', async () => {
            expect((await as(mom, teamRoutes).delete(`/api/teams/${team.id}/membership`)).status).toBe(200);
        });
    });

    describe('family link', () => {
        const getToken = async (body = {}) => {
            const res = await as(coach).post(`/api/teams/${team.id}/family-link`).send(body);
            return new URL(res.body.data.url).searchParams.get('invite');
        };

        test('lets in more than one family, and stays the same until it is reset', async () => {
            const token = await getToken();
            for (const email of ['a@example.com', 'b@example.com']) {
                const user = await seedUser(email);
                const res = await as(user, inviteRoutes).post(`/api/invites/${token}/accept`);
                expect(res.body).toEqual({ success: true, data: { teamId: team.id } });
            }
            const { rows } = await pool.query(`SELECT count(*)::int AS n FROM team_members WHERE role = 'family'`);
            expect(rows[0].n).toBe(4);

            expect(await getToken()).toBe(token);
            const fresh = await getToken({ reset: true });
            expect(fresh).not.toBe(token);
            const stale = await as(await seedUser('c@example.com'), inviteRoutes).post(`/api/invites/${token}/accept`);
            expect(stale.body.success).toBe(false);
        });

        test('leaves a coach who taps it a coach', async () => {
            const token = await getToken();
            const res = await as(coach, inviteRoutes).post(`/api/invites/${token}/accept`);
            expect(res.body.success).toBe(true);
            const { rows } = await pool.query('SELECT role FROM team_members WHERE user_id = $1', [coach.id]);
            expect(rows).toEqual([{ role: 'owner' }]);
        });

        test('describes itself signed out, and expires', async () => {
            const token = await getToken();
            expect((await as(null, inviteRoutes).get(`/api/invites/${token}`)).body.data)
                .toMatchObject({ teamName: 'Tigers', role: 'family' });
            await pool.query(`UPDATE team_family_links SET expires_at = NOW() - INTERVAL '1 minute'`);
            expect((await as(null, inviteRoutes).get(`/api/invites/${token}`)).body.success).toBe(false);
            expect(await getToken()).not.toBe(token);
        });
    });

    describe('chat', () => {
        const send = (user, body, extra = {}) => as(user).post(`/api/teams/${team.id}/messages`)
            .send({ body, clientId: `${body}-id`, ...extra });
        const read = async user => (await as(user).get(`/api/teams/${team.id}/messages`)).body;
        const unread = async user => (await as(user).get(`/api/teams/${team.id}/hub`)).body.data.unread;

        test('reaches the team, unread to everyone but the sender', async () => {
            const sent = await send(mom, 'Is it raining?');
            expect(sent.body.data).toMatchObject({ mine: true, author: { name: 'mom', isCoach: false } });
            expect((await read(coach)).data[0]).toMatchObject({ body: 'Is it raining?', mine: false });
            expect([await unread(mom), await unread(coach)]).toEqual([0, 1]);

            await as(coach).put(`/api/teams/${team.id}/messages/read`).send({ lastId: sent.body.data.id });
            expect(await unread(coach)).toBe(0);
        });

        test('a retry does not post twice', async () => {
            const first = await send(mom, 'hi');
            const again = await send(mom, 'hi');
            expect(again.body.data.id).toBe(first.body.data.id);
            expect((await read(mom)).data).toHaveLength(1);
        });

        test('reading ahead of the chat does not hide what comes next', async () => {
            await as(coach).put(`/api/teams/${team.id}/messages/read`).send({ lastId: 999999 });
            await send(mom, 'later');
            expect(await unread(coach)).toBe(1);
        });

        test('only coaches announce', async () => {
            expect((await send(mom, 'x', { announcement: true })).status).toBe(403);
            expect((await send(coach, 'y', { announcement: true })).body.data.announcement).toBe(true);
        });

        test('a removed message loses its words; only its author or a coach may remove it', async () => {
            const { id } = (await send(mom, 'oops')).body.data;
            expect((await as(dad).delete(`/api/teams/${team.id}/messages/${id}`)).status).toBe(403);
            expect((await as(coach).delete(`/api/teams/${team.id}/messages/${id}`)).status).toBe(200);
            expect((await read(dad)).data[0]).toMatchObject({ body: '', deleted: true });
            const { rows } = await pool.query('SELECT body FROM team_messages');
            expect(rows[0].body).toBe('');
            expect(await unread(dad)).toBe(0);
        });

        test('an owner may clear the line a removed message leaves, and nothing else', async () => {
            const { id } = (await send(mom, 'test')).body.data;
            const kept = (await send(mom, 'kept')).body.data.id;
            const clear = (user, messageId, teamId = team.id) =>
                as(user).delete(`/api/teams/${teamId}/messages/${messageId}/line`);
            expect((await clear(coach, id)).status).toBe(404);
            await as(mom).delete(`/api/teams/${team.id}/messages/${id}`);

            expect((await clear(mom, id)).status).toBe(403);
            await pool.query(`UPDATE team_members SET role = 'coach' WHERE user_id = $1`, [dad.id]);
            expect((await clear(dad, id)).status).toBe(403);
            const other = await seedTeam(coach, 'Lions');
            expect((await clear(coach, id, other.id)).status).toBe(404);

            expect((await clear(coach, id)).status).toBe(200);
            expect((await read(mom)).data.map(m => m.id)).toEqual([kept]);
        });

        test('pages back through a long chat', async () => {
            await pool.query(
                `INSERT INTO team_messages (team_id, user_id, client_id, body)
                 SELECT $1, $2, i::text, 'm' || i FROM generate_series(1, 60) i`,
                [team.id, mom.id]
            );
            const latest = await read(dad);
            expect([latest.data.length, latest.hasMore, latest.data.at(-1).body]).toEqual([50, true, 'm60']);
            const older = (await as(dad).get(`/api/teams/${team.id}/messages?before=${latest.data[0].id}`)).body;
            expect([older.data.length, older.hasMore, older.data[0].body]).toEqual([10, false, 'm1']);
        });

        test('refuses the empty and the endless', async () => {
            expect((await send(mom, '   ')).status).toBe(400);
            expect((await send(mom, 'x'.repeat(2001), { clientId: 'long' })).status).toBe(400);
        });
    });

    describe('snack sign-up', () => {
        const signup = (user, event, duty = 'snack') =>
            as(user, fixtureRoutes).post(`/api/fixtures/${event.id}/signups/${duty}`);

        test('two families at once: one gets it, the other is told who did', async () => {
            const event = await addEvent();
            const results = await Promise.all([signup(mom, event), signup(dad, event)]);
            expect(results.map(r => r.status).sort()).toEqual([200, 409]);
            const winner = results.find(r => r.status === 200).body.data;
            const loser = results.find(r => r.status === 409).body;
            expect(loser.error).toBe(`${winner.snackParent} already has this one`);
        });

        test('goes under the family name, and can be given back only by them', async () => {
            const event = await addEvent();
            await as(mom).put(`/api/teams/${team.id}/hub/me`).send({ familyLabel: "Mia's Family" });
            expect((await signup(mom, event)).body.data).toMatchObject({ snackParent: "Mia's Family", snackUserId: mom.id });
            expect((await signup(mom, event)).status).toBe(200);

            const release = user => as(user, fixtureRoutes).delete(`/api/fixtures/${event.id}/signups/snack`);
            expect((await release(dad)).status).toBe(409);
            expect((await release(mom)).body.data).toMatchObject({ snackParent: '', snackUserId: null });
        });

        test('a coach naming somebody else ends the claim; other edits keep it', async () => {
            const event = await addEvent();
            await signup(mom, event);
            const edit = body => as(coach, fixtureRoutes).put(`/api/fixtures/${event.id}`).send(body);
            expect((await edit({ location: 'Field 3' })).body.data.snackUserId).toBe(mom.id);
            expect((await edit({ snackParent: 'mom' })).body.data.snackUserId).toBe(mom.id);
            expect((await edit({ snackParent: 'Leo' })).body.data).toMatchObject({ snackParent: 'Leo', snackUserId: null });
        });

        test('someone leaving, or removed, opens what they had still to bring and nothing else', async () => {
            const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
            const next = await addEvent({ game_date: day(3) });
            const played = await addEvent({ game_date: day(-7), snack_user_id: mom.id, snack_parent: 'mom' });
            const dads = await addEvent({ game_date: day(3) });
            await signup(mom, next);
            await signup(mom, next, 'fruit');
            await signup(dad, dads);

            await as(mom, teamRoutes).delete(`/api/teams/${team.id}/membership`);
            const read = async ({ id }) => (await pool.query('SELECT * FROM fixtures WHERE id = $1', [id])).rows[0];
            expect(await read(next)).toMatchObject({
                snack_parent: '', snack_user_id: null, fruit_parent: '', fruit_user_id: null
            });
            expect(await read(played)).toMatchObject({ snack_parent: 'mom', snack_user_id: mom.id });
            expect((await read(dads)).snack_user_id).toBe(dad.id);

            const { rows } = await pool.query('SELECT id FROM team_members WHERE user_id = $1', [dad.id]);
            await as(coach, teamRoutes).delete(`/api/teams/${team.id}/members/${rows[0].id}`);
            expect(await read(dads)).toMatchObject({ snack_parent: '', snack_user_id: null });
        });

        test('backing out in the week of the game tells the coaches', async () => {
            const event = await addEvent({ game_date: '2026-09-12' });
            const told = [];
            const notify = async (teamId, kind, messageFor, options) => told.push({ ...messageFor(), options });
            const at = now => notifyBackedOut(event, 'the snack', "Mia's Family", mom.id, { now: new Date(now), notify });

            expect(await at('2026-09-01T12:00:00Z')).toBe(false);
            expect(await at('2026-09-13T12:00:00Z')).toBe(false);
            expect(await at('2026-09-10T12:00:00Z')).toBe(true);
            expect(told).toHaveLength(1);
            expect(told[0].title).toMatch(/nobody has the snack$/);
            expect(told[0].body).toMatch(/^Mia's Family can't bring it any more\.\nGame vs Strikers · /);
            expect(told[0].options).toEqual({ exceptUserId: mom.id, coachesOnly: true });

            for (const user of [coach, mom, dad]) {
                await pool.query(
                    "INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, 'k', 'a')",
                    [user.id, `https://fcm.googleapis.com/${user.id}`]);
            }
            const reached = [];
            await notifyTeam(team.id, 'schedule', id => reached.push(id), { coachesOnly: true, send: async () => {} });
            expect(reached).toEqual([coach.id]);
        });

        test('not for practices, canceled games, strangers or made-up duties', async () => {
            expect((await signup(mom, await addEvent({ event_type: 'practice' }))).status).toBe(409);
            expect((await signup(mom, await addEvent({ status: 'canceled' }))).status).toBe(409);
            expect((await signup(await seedUser('x@example.com'), await addEvent())).status).toBe(403);
            expect((await signup(mom, await addEvent(), 'constructor')).status).toBe(400);
        });
    });

    describe('who is going', () => {
        const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
        const at = { gameDate: day(3), gameTime: '14:00' };
        const reply = (user, event, going, when = at) =>
            as(user).put(`/api/fixtures/${event.id}/reply`).send({ going, ...when });
        const read = async user => (await as(user).get(`/api/teams/${team.id}/replies`)).body.data;
        const upcoming = (fields = {}) => addEvent({ game_date: at.gameDate, ...fields });

        test('a coach sees everyone, a family only itself', async () => {
            const event = await upcoming();
            expect((await reply(mom, event, true)).status).toBe(200);
            expect(await read(mom)).toEqual({ [event.id]: { mine: true } });
            expect(await read(dad)).toEqual({ [event.id]: { mine: null } });
            expect(await read(coach)).toEqual({ [event.id]: { mine: null, people: [
                { name: 'dad', going: null }, { name: 'mom', going: true }
            ] } });
            const viewer = await seedUser('viewer@example.com');
            await addMember(team, viewer, 'viewer');
            expect(await read(viewer)).toEqual({ [event.id]: { mine: null } });
            const list = await as(dad, fixtureRoutes).get(`/api/teams/${team.id}/fixtures`);
            expect(JSON.stringify(list.body)).not.toMatch(/going/i);
        });

        test('can be changed, taken back, and leaves with the member', async () => {
            const event = await upcoming({ event_type: 'practice' });
            await reply(mom, event, true);
            await reply(mom, event, false);
            expect((await read(mom))[event.id].mine).toBe(false);
            await reply(mom, event, null);
            expect((await read(mom))[event.id].mine).toBe(null);
            await reply(mom, event, true);
            await pool.query('DELETE FROM team_members WHERE user_id = $1', [mom.id]);
            expect((await read(coach))[event.id].people).toEqual([{ name: 'dad', going: null }]);
        });

        test('an event that moves asks again, and moving it back restores the answer', async () => {
            const event = await upcoming();
            await reply(mom, event, true);
            const move = date => pool.query('UPDATE fixtures SET game_date = $2 WHERE id = $1', [event.id, date]);
            await move(day(4));
            expect((await read(mom))[event.id].mine).toBe(null);
            // Still showing the old day
            expect((await reply(mom, event, false)).status).toBe(409);
            await move(at.gameDate);
            expect((await read(mom))[event.id].mine).toBe(true);
        });

        test('works before the time is settled', async () => {
            const event = await upcoming({ game_time: null });
            expect((await reply(mom, event, true, { ...at, gameTime: '' })).status).toBe(200);
            expect((await read(mom))[event.id].mine).toBe(true);
        });

        test('refuses strangers, canceled events and nonsense', async () => {
            const event = await upcoming();
            expect((await reply(await seedUser('x@example.com'), event, true)).status).toBe(403);
            expect((await reply(mom, event, 'yes')).status).toBe(400);
            expect((await reply(mom, event, true, {})).status).toBe(400);
            await pool.query(`UPDATE fixtures SET status = 'canceled'`);
            expect((await reply(mom, event, true)).status).toBe(409);
        });
    });

    describe('changing several practices at once', () => {
        const put = (user, ids, updates) => as(user, fixtureRoutes)
            .put(`/api/teams/${team.id}/fixtures`).send({ ids, updates });

        test('changes those named, on this team only', async () => {
            const [a, b, c] = [await addEvent({ event_type: 'practice' }), await addEvent({ event_type: 'practice' }), await addEvent()];
            const other = await seedTeam(coach, 'Lions');
            await pool.query('UPDATE fixtures SET team_id = $1 WHERE id = $2', [other.id, c.id]);
            const res = await put(coach, [a.id, b.id, c.id, 'made-up-here'], { gameTime: '18:30', location: "O'Neil Park" });
            expect(res.status).toBe(200);
            expect(res.body.data.map(f => f.id).sort()).toEqual([a.id, b.id].sort());
            const { rows } = await pool.query('SELECT id, game_time, location FROM fixtures');
            const byId = Object.fromEntries(rows.map(r => [r.id, [r.game_time, r.location]]));
            expect(byId).toEqual({ [a.id]: ['18:30', "O'Neil Park"], [b.id]: ['18:30', "O'Neil Park"], [c.id]: ['14:00', 'Field 2'] });
        });

        test('is for coaches, and refuses what each event has its own of', async () => {
            const { id } = await addEvent();
            expect((await put(mom, [id], { location: 'x' })).status).toBe(403);
            for (const [ids, updates] of [
                [[id], { gameDate: '2026-01-01' }], [[id], { snackParent: 'x' }], [[id], {}], [[id], { status: 'lost' }],
                [[id], { location: { a: 1 } }], [[id], null], [[], { location: 'x' }], ['x', { location: 'x' }],
                [Array(201).fill(id), { location: 'x' }]
            ]) expect((await put(coach, ids, updates)).status).toBe(400);
        });
    });

    test('practices are created in bulk with their end time and series', async () => {
        const practice = { eventType: 'practice', opponent: 'Practice', gameTime: '17:00', endTime: '18:00', seriesId: 's1' };
        const res = await as(coach, fixtureRoutes).post(`/api/teams/${team.id}/fixtures/bulk`)
            .send({ fixtures: ['2026-09-01', '2026-09-08'].map(gameDate => ({ ...practice, gameDate })) });
        expect(res.body.data).toHaveLength(2);
        expect(res.body.data[1]).toMatchObject({ ...practice, gameDate: '2026-09-08' });
    });

    describe('reminders', () => {
        // 2pm in Honolulu on Sep 12 is midnight UTC on the 13th
        const START = Date.parse('2026-09-13T00:00:00Z');
        const hoursBefore = h => new Date(START - h * 3600 * 1000);
        let sent;
        const notify = async (teamId, kind, messageFor) => { sent.push(messageFor); };
        const run = h => sendDueReminders({ now: hoursBefore(h), notify });

        beforeEach(async () => {
            sent = [];
            await as(coach).put(`/api/teams/${team.id}/hub/reminders`).send({ timezone: 'Pacific/Honolulu' });
        });

        test('one a day ahead and one two hours ahead, each once', async () => {
            await addEvent();
            const counts = [];
            for (const h of [25, 23.9, 23, 3, 1.9, 1, -1]) counts.push(await run(h));
            expect(counts).toEqual([0, 1, 0, 0, 1, 0, 0]);
        });

        test('two servers at once send one', async () => {
            await addEvent();
            const both = await Promise.all([run(20), run(20)]);
            expect(both.reduce((a, b) => a + b)).toBe(1);
        });

        test('says who has the snack, and tells them it is theirs', async () => {
            await addEvent({ snack_parent: "Mia's Family", snack_user_id: mom.id });
            await run(20);
            expect(sent[0](mom.id)).toMatchObject({
                title: 'Tigers: Game vs Strikers',
                body: "You're bringing the snack.\nTomorrow 2:00 PM · Field 2"
            });
            expect(sent[0](dad.id).body).toBe("Tomorrow 2:00 PM · Field 2\nSnack: Mia's Family\nAre you going? Tap to answer.");
        });

        test('the day before asks families who have not answered; two hours before asks nobody', async () => {
            const event = await addEvent();
            await as(mom).put(`/api/fixtures/${event.id}/reply`)
                .send({ going: false, gameDate: '2026-09-12', gameTime: '14:00' });
            await run(20);
            const asks = (message, user) => message(user.id).body.includes('Are you going?');
            expect([mom, dad, coach].map(u => asks(sent[0], u))).toEqual([false, true, false]);
            await run(1);
            expect(asks(sent[1], dad)).toBe(false);
        });

        test('silent when canceled, switched off, or with no time zone', async () => {
            const event = await addEvent();
            await pool.query(`UPDATE fixtures SET status = 'canceled' WHERE id = $1`, [event.id]);
            expect(await run(20)).toBe(0);
            await pool.query(`UPDATE fixtures SET status = 'upcoming'`);
            await pool.query('UPDATE teams SET reminders_enabled = FALSE');
            expect(await run(20)).toBe(0);
            await pool.query('UPDATE teams SET reminders_enabled = TRUE, timezone = NULL');
            expect(await run(20)).toBe(0);
        });

        test('a rescheduled event is reminded about again', async () => {
            const event = await addEvent();
            expect(await run(20)).toBe(1);
            await pool.query(`UPDATE fixtures SET game_date = '2026-09-13' WHERE id = $1`, [event.id]);
            expect(await run(-4)).toBe(1);
        });

        test('a cancellation goes out at once; a move replaces the reminder it would repeat', async () => {
            const event = await addEvent();
            const now = hoursBefore(20);
            expect(await notifyEventChange(event, { ...event, status: 'canceled' }, coach.id, { now, notify })).toBe(true);
            expect(sent[0]()).toMatchObject({ title: 'CANCELED: Game vs Strikers' });

            const { rows: [moved] } = await pool.query(
                `UPDATE fixtures SET game_time = '15:00' WHERE id = $1 RETURNING *`, [event.id]);
            expect(await notifyEventChange(event, moved, coach.id, { now, notify })).toBe(true);
            expect(sent[1]().body).toBe('Tigers\nTomorrow 3:00 PM · Field 2\nAre you going? Tap to answer.');
            expect(await run(20)).toBe(0);

            // Notes, snacks and games already played are nobody's lock screen
            expect(await notifyEventChange(event, { ...event, notes: 'x' }, coach.id, { now, notify })).toBe(false);
            expect(await notifyEventChange(event, { ...event, location: 'x' }, coach.id,
                { now: hoursBefore(-48), notify })).toBe(false);
        });

        test('several changed together are one notification', async () => {
            const days = ['2026-09-08', '2026-09-12', '2026-09-19', '2026-09-26'];
            const before = [];
            for (const game_date of days) before.push(await addEvent({ event_type: 'practice', opponent: 'Practice', game_date }));
            const now = hoursBefore(20);
            const change = fields => notifyEventChanges(before.map(b => [b, { ...b, ...fields }]), coach.id, { now, notify });

            // The first has been and gone
            expect(await change({ status: 'canceled' })).toBe(true);
            expect(sent).toHaveLength(1);
            expect(sent[0]()).toMatchObject({
                title: 'CANCELED: 3 practices', body: 'Tigers\nTomorrow to Sat, Sep 26 · 2:00 PM · Field 2'
            });

            expect(await change({ game_time: '15:00' })).toBe(true);
            expect(sent[1]()).toMatchObject({
                title: '3 practices: new time',
                body: 'Tigers\nTomorrow to Sat, Sep 26 · 3:00 PM · Field 2\nAre you going? Tap to answer.'
            });
            expect(await change({ notes: 'x' })).toBe(false);
            expect(sent).toHaveLength(2);
        });

        test('opening the app elsewhere does not move the team', async () => {
            const put = body => as(coach).put(`/api/teams/${team.id}/hub/reminders`).send(body);
            expect((await put({ timezone: 'Europe/Paris', onlyIfUnset: true })).body.data.timezone).toBe('Pacific/Honolulu');
            expect((await put({ timezone: 'Europe/Paris' })).body.data.timezone).toBe('Europe/Paris');
            expect((await put({ timezone: 'Nope' })).status).toBe(400);
        });
    });

    describe('calendar', () => {
        const link = async (user, body = {}) => {
            const res = await as(user, calendarRoutes).post(`/api/teams/${team.id}/calendar`).send(body);
            return res.body.data && new URL(res.body.data.url).pathname;
        };
        // Signed in as nobody, as a calendar app is
        const fetchFeed = path => as(null, calendarRoutes).get(path);
        const soon = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

        test('a moved game keeps its identity, and an unchanged schedule is not sent twice', async () => {
            await pool.query("UPDATE teams SET timezone = 'Pacific/Honolulu' WHERE id = $1", [team.id]);
            const event = await addEvent({ game_date: soon });
            const path = await link(mom);
            const before = await fetchFeed(path);
            expect(before.status).toBe(200);
            expect(before.headers['content-type']).toMatch(/^text\/calendar/);
            expect(before.text).toContain(`UID:${event.id}@shinguard.app`);
            expect((await fetchFeed(path).set('If-None-Match', before.headers.etag)).status).toBe(304);

            await as(coach, fixtureRoutes).put(`/api/fixtures/${event.id}`).send({ gameTime: '10:00' });
            const after = await fetchFeed(path).set('If-None-Match', before.headers.etag);
            expect(after.status).toBe(200);
            expect(after.text).toContain(`UID:${event.id}@shinguard.app`);
            // 10am in Honolulu
            expect(after.text).toContain(`DTSTART:${soon.replace(/-/g, '')}T200000Z`);
        });

        test('tells each what they are bringing, and nobody else', async () => {
            const event = await addEvent({ game_date: soon });
            await as(mom, fixtureRoutes).post(`/api/fixtures/${event.id}/signups/snack`);
            expect((await fetchFeed(await link(mom))).text).toContain("You're bringing the snack.");
            const dads = (await fetchFeed(await link(dad))).text;
            expect(dads).not.toMatch(/bringing|snack|mom/i);
        });

        test('is one address per member until replaced, and ends with the membership', async () => {
            const first = await link(mom);
            expect(await link(mom)).toBe(first);
            expect(await link(dad)).not.toBe(first);

            const second = await link(mom, { reset: true });
            expect((await fetchFeed(first)).status).toBe(404);
            expect((await fetchFeed(second)).status).toBe(200);
            await as(mom, teamRoutes).delete(`/api/teams/${team.id}/membership`);
            expect((await fetchFeed(second)).status).toBe(404);
        });

        test('is not for strangers, and shows one team', async () => {
            expect(await link(await seedUser('x@example.com'))).toBeUndefined();
            const other = await seedTeam(coach, 'Lions');
            await pool.query(
                "INSERT INTO fixtures (team_id, game_date, opponent) VALUES ($1, $2, 'Secret')", [other.id, soon]);
            expect((await fetchFeed(await link(coach))).text).not.toContain('Secret');
            for (const bad of ['null', 'undefined', '%00', 'x'.repeat(500)]) {
                expect((await fetchFeed(`/api/calendar/${bad}.ics`)).status).not.toBe(200);
            }
        });
    });

    describe('push', () => {
        const subscribe = (user, endpoint) => as(user).post('/api/push/subscriptions')
            .send({ endpoint, keys: { p256dh: 'p', auth: 'a' } });
        const url = n => `https://fcm.googleapis.com/fcm/send/${n}`;

        test('refuses to be pointed at anything but a push service', async () => {
            for (const bad of ['http://fcm.googleapis.com/x', 'https://localhost/x', 'https://169.254.169.254/',
                'https://fcm.googleapis.com.evil.com/x', 'https://evilpush.apple.com/x', 'https://fcm.googleapis.com:8080/x', 'x']) {
                expect((await subscribe(mom, bad)).status).toBe(400);
            }
            expect((await subscribe(mom, 'https://web.push.apple.com/abc')).status).toBe(200);
        });

        test('goes to whoever wants it, not the sender, and drops dead devices', async () => {
            await subscribe(coach, url('coach'));
            await subscribe(mom, url('mom'));
            await subscribe(dad, url('dad'));
            await as(dad).put(`/api/teams/${team.id}/hub/me`).send({ notifyChat: false });

            const reached = [];
            const send = async (sub) => {
                reached.push(sub.endpoint);
                throw Object.assign(new Error('gone'), { statusCode: 410 });
            };
            await notifyTeam(team.id, 'chat', () => ({}), { exceptUserId: coach.id, send });
            expect(reached).toEqual([url('mom')]);
            const { rows } = await pool.query('SELECT endpoint FROM push_subscriptions ORDER BY 1');
            expect(rows.map(r => r.endpoint)).toEqual([url('coach'), url('dad')]);
        });

        test('a phone follows the account signed in on it', async () => {
            await subscribe(mom, url('phone'));
            await subscribe(dad, url('phone'));
            const { rows } = await pool.query('SELECT user_id FROM push_subscriptions');
            expect(rows).toEqual([{ user_id: dad.id }]);
        });

        test('one signing key, whoever asks first', async () => {
            const [a, b] = await Promise.all([as(mom).get('/api/push/key'), as(dad).get('/api/push/key')]);
            expect(a.body.data).toBeTruthy();
            expect(a.body.data).toBe(b.body.data);
        });
    });
});
