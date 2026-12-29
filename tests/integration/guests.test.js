/**
 * Joining by name against a real PostgreSQL, with real sessions: for a guest
 * the session is the account, so faking it would test very little.
 */

import { describe, test, expect, beforeAll, beforeEach, afterAll } from '@jest/globals';
import express from 'express';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import passport from 'passport';
import request from 'supertest';
import {
    hasDb, pool, applySchema, truncateAll, seedUser, seedTeam,
    guestRoutes, hubRoutes, inviteRoutes, teamRoutes, playerRoutes
} from './helpers/db.js';
import { buildApp } from '../helpers/test-app.js';

const { default: authRoutes } = await import('../../server/routes/auth.js');
const { configurePassport } = hasDb ? await import('../../server/auth.js') : {};
const { pruneTeamlessGuests } = await import('../../server/maintenance.js');

const suite = hasDb ? describe : describe.skip;

suite('joining by name', () => {
    let app; let coach; let team;

    beforeAll(async () => {
        await applySchema();
        configurePassport();
        app = express();
        app.use(express.json());
        app.use(session({
            store: new (connectPgSimple(session))({ pool, tableName: 'session', pruneSessionInterval: false }),
            secret: 'test', resave: false, saveUninitialized: false,
            cookie: { maxAge: 7 * 24 * 60 * 60 * 1000 }
        }));
        app.use(passport.initialize(), passport.session());
        app.use(authRoutes, guestRoutes, hubRoutes, inviteRoutes, teamRoutes, playerRoutes);
    });
    beforeEach(async () => {
        await truncateAll();
        coach = await seedUser('coach@example.com');
        team = await seedTeam(coach);
        await pool.query(
            `INSERT INTO team_family_links (team_id, token, expires_at) VALUES ($1, 'link', NOW() + INTERVAL '1 day')`,
            [team.id]
        );
    });
    afterAll(() => pool.end());

    async function join(name = 'Kim') {
        const agent = request.agent(app);
        const res = await agent.post('/api/invites/link/join').send({ name });
        return { agent, res };
    }

    test('a name is enough for the hub, and for nothing of the coach\'s', async () => {
        const { agent, res } = await join('  Kim   Lee ');
        expect(res.body).toEqual({ success: true, data: { teamId: team.id } });
        expect((await agent.get('/api/auth/me')).body.data).toMatchObject({ displayName: 'Kim Lee', isGuest: true, email: null });
        expect((await agent.get('/api/teams')).body.data).toEqual([expect.objectContaining({ id: team.id, role: 'family' })]);
        expect((await agent.get(`/api/teams/${team.id}/hub`)).body.data.familyLabel).toBe('Kim Lee');
        const sent = await agent.post(`/api/teams/${team.id}/messages`).send({ clientId: 'a', body: 'Hi' });
        expect(sent.body.data.author).toMatchObject({ name: 'Kim Lee', isCoach: false });
        expect((await agent.get(`/api/teams/${team.id}/players`)).status).toBe(403);
        expect((await agent.get(`/api/teams/${team.id}/members`)).status).toBe(403);
    });

    test('the sign-in lasts a season, in the cookie and in the database, after more visits too', async () => {
        const { agent, res } = await join();
        const expires = new Date(/Expires=([^;]+)/.exec(res.headers['set-cookie'][0])[1]);
        const days = (date) => (date - Date.now()) / 86400000;
        expect(days(expires)).toBeGreaterThan(395);
        await agent.get('/api/auth/me');
        const { rows } = await pool.query(`SELECT expire FROM session WHERE sess->'passport'->>'user' = (SELECT id::text FROM profiles WHERE is_guest)`);
        expect(rows).toHaveLength(1);
        expect(days(rows[0].expire)).toBeGreaterThan(395);
    });

    test('no two people on a team share a name, whoever is first', async () => {
        expect((await join('COACH')).res.status).toBe(409);
        const both = await Promise.all([join('Kim'), join('kim')]);
        expect(both.map(({ res }) => res.status).sort()).toEqual([200, 409]);
        // Spelled with an invisible character, it is still the same name
        expect((await join('K\u200Bim')).res.status).toBe(409);
        const { rows } = await pool.query('SELECT count(*)::int AS n FROM profiles WHERE is_guest');
        expect(rows[0].n).toBe(1);
    });

    test('a bad name or a dead link joins nobody', async () => {
        for (const name of ['', '   ', '\u200B', 'x'.repeat(61), 7, undefined]) {
            expect((await join(name === undefined ? null : name)).res.status).toBe(400);
        }
        await pool.query(`UPDATE team_family_links SET expires_at = NOW() - INTERVAL '1 second'`);
        expect((await join()).res.status).toBe(404);
    });

    test('a coach invitation needs Google, by either door', async () => {
        await pool.query(
            `INSERT INTO team_members (team_id, role, invite_token, invite_expires_at)
             VALUES ($1, 'coach', 'coach-invite', NOW() + INTERVAL '1 day')`, [team.id]
        );
        expect((await request(app).post('/api/invites/coach-invite/join').send({ name: 'Kim' })).status).toBe(404);
        const { agent } = await join();
        expect((await agent.post('/api/invites/coach-invite/accept')).status).toBe(403);
        expect((await agent.post('/api/teams').send({ name: 'Mine' })).status).toBe(403);
        const { rows } = await pool.query(`SELECT joined_at FROM team_members WHERE invite_token = 'coach-invite'`);
        expect(rows).toEqual([{ joined_at: null }]);
    });

    test('a guest joins a second team from its link', async () => {
        const { agent } = await join();
        const other = await seedTeam(coach, 'Lions');
        await pool.query(`INSERT INTO team_family_links (team_id, token, expires_at) VALUES ($1, 'lions', NOW() + INTERVAL '1 day')`, [other.id]);
        expect((await agent.post('/api/invites/lions/accept')).body.success).toBe(true);
        expect((await agent.get(`/api/teams/${other.id}/hub`)).body.data.familyLabel).toBe('Kim');
    });

    test('a code opens the same membership elsewhere, once', async () => {
        const { agent } = await join();
        const first = (await agent.post('/api/guest/code')).body.data.code;
        const { code } = (await agent.post('/api/guest/code')).body.data;
        const redeem = (typed) => {
            const phone = request.agent(app);
            return phone.post('/api/guest/redeem').send({ code: typed }).then((res) => ({ phone, res }));
        };
        expect((await redeem(first)).res.status).toBe(404); // replaced by the second
        const { phone, res } = await redeem(` ${code.slice(0, 4).toLowerCase()}-${code.slice(4)} `);
        expect(res.status).toBe(200);
        const id = async (who) => (await who.get('/api/auth/me')).body.data.id;
        expect(await id(phone)).toBe(await id(agent));
        expect((await redeem(code)).res.status).toBe(404);
        expect((await redeem(undefined)).res.status).toBe(404);
    });

    test('an expired code opens nothing, and a Google account has none', async () => {
        const { agent } = await join();
        const { code } = (await agent.post('/api/guest/code')).body.data;
        await pool.query(`UPDATE guest_codes SET expires_at = NOW() - INTERVAL '1 second'`);
        expect((await request(app).post('/api/guest/redeem').send({ code })).status).toBe(404);
        expect((await request(buildApp(guestRoutes, coach)).post('/api/guest/code')).status).toBe(403);
    });

    test('a guest renames themselves everywhere, but not to a teammate or to nothing', async () => {
        const { agent } = await join();
        const rename = (familyLabel) => agent.put(`/api/teams/${team.id}/hub/me`).send({ familyLabel });
        expect((await rename('Coach')).status).toBe(409);
        expect((await rename(' ')).status).toBe(400);
        expect((await rename('Kim L')).status).toBe(200);
        expect((await agent.get('/api/auth/me')).body.data.displayName).toBe('Kim L');
    });

    test('the owner sees who joined by name, and removing them ends it', async () => {
        const { agent } = await join();
        const owner = request(buildApp(teamRoutes, coach));
        const { data } = (await owner.get(`/api/teams/${team.id}/members`)).body;
        const guest = data.find((m) => m.isGuest);
        expect(guest.displayName).toBe('Kim');
        expect(data.filter((m) => m.isGuest)).toHaveLength(1);

        await pool.query(`UPDATE profiles SET created_at = NOW() - INTERVAL '2 days'`);
        expect(await pruneTeamlessGuests(pool)).toBe(0);
        expect((await owner.delete(`/api/teams/${team.id}/members/${guest.id}`)).body.success).toBe(true);
        expect((await agent.get(`/api/teams/${team.id}/messages`)).status).toBe(403);
        expect(await pruneTeamlessGuests(pool)).toBe(1);
        expect((await agent.get('/api/auth/me')).body.data).toBeNull();
        expect((await pool.query('SELECT id FROM profiles')).rows).toEqual([{ id: coach.id }]);
    });
});
