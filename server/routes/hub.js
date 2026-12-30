/**
 * Team hub routes: who is going, chat, notifications and the family link.
 *
 * Everything here is open to families unless it says otherwise.
 */

import { Router } from 'express';
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import pool from '../db.js';
import { getTeamRole, requireAuth, requireTeamAccess, roleSatisfies } from '../middleware.js';
import { broadcast, openStream } from '../live.js';
import { getPushKeys, inBackground, isPushEndpoint, notifyTeam } from '../push.js';
import { isTimezone } from '../event-time.js';
import { cleanName, isNameTaken } from '../guests.js';
import { REPLY_STANDS } from '../reminders.js';

const router = Router();

const PAGE_SIZE = 50;
const MAX_MESSAGE = 2000;
const MAX_LABEL = 60;
const FAMILY_LINK_DAYS = 30;

/** One person's typing speed, with room to spare. */
const messageLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: req => `chat:${req.user.id}`,
    message: { success: false, error: 'You are sending messages too quickly. Wait a moment.' }
});

function fail(res, what, error) {
    console.error(`${what} error:`, error);
    res.status(500).json({ success: false, error: 'Internal server error' });
}

/** A message as the API exposes it. A removed one says so and nothing else. */
function mapMessage(m, userId) {
    return {
        id: Number(m.id),
        clientId: m.client_id,
        body: m.deleted_at ? '' : m.body,
        deleted: Boolean(m.deleted_at),
        announcement: m.is_announcement,
        createdAt: m.created_at,
        mine: m.user_id === userId,
        author: {
            id: m.user_id,
            name: m.display_name || 'Former member',
            avatarUrl: m.avatar_url || null,
            familyLabel: m.family_label || null,
            isCoach: roleSatisfies(m.role, 'coach')
        }
    };
}

const SELECT_MESSAGES = `
    SELECT m.*, p.display_name, p.avatar_url, tm.family_label, tm.role
    FROM team_messages m
    LEFT JOIN profiles p ON p.id = m.user_id
    LEFT JOIN team_members tm ON tm.team_id = m.team_id AND tm.user_id = m.user_id`;

// What the hub needs before any tab of it is opened
router.get('/api/teams/:teamId/hub', requireTeamAccess('family'), async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT t.timezone, t.reminders_enabled, tm.family_label, tm.notify_chat, tm.notify_schedule,
                    (SELECT count(*)::int FROM team_messages m
                     WHERE m.team_id = t.id AND m.id > tm.last_read_message_id
                       AND m.deleted_at IS NULL AND m.user_id IS DISTINCT FROM tm.user_id) AS unread
             FROM teams t JOIN team_members tm ON tm.team_id = t.id
             WHERE t.id = $1 AND tm.user_id = $2`,
            [req.params.teamId, req.user.id]
        );
        const row = rows[0];
        res.json({
            success: true,
            data: {
                unread: row.unread,
                timezone: row.timezone,
                remindersEnabled: row.reminders_enabled,
                familyLabel: row.family_label || '',
                notifyChat: row.notify_chat,
                notifySchedule: row.notify_schedule
            }
        });
    } catch (error) {
        fail(res, 'Hub', error);
    }
});

// Your own settings on this team
router.put('/api/teams/:teamId/hub/me', requireTeamAccess('family'), async (req, res) => {
    const { familyLabel, notifyChat, notifySchedule } = req.body;
    if (familyLabel !== undefined && (typeof familyLabel !== 'string' || familyLabel.trim().length > MAX_LABEL)) {
        return res.status(400).json({ success: false, error: `Family name must be under ${MAX_LABEL} characters` });
    }
    for (const flag of [notifyChat, notifySchedule]) {
        if (flag !== undefined && typeof flag !== 'boolean') {
            return res.status(400).json({ success: false, error: 'Notification settings must be true or false' });
        }
    }

    try {
        // For a guest it is the only name they have, in chat as well
        if (req.user.is_guest && familyLabel !== undefined) {
            const name = cleanName(familyLabel);
            if (!name) return res.status(400).json({ success: false, error: 'Enter a name' });
            if (await isNameTaken(pool, req.params.teamId, name, req.user.id)) {
                return res.status(409).json({ success: false, error: 'Someone on the team already uses that name' });
            }
            await pool.query('UPDATE profiles SET display_name = $2 WHERE id = $1', [req.user.id, name]);
        }
        await pool.query(
            `UPDATE team_members
             SET family_label = COALESCE($3, family_label),
                 notify_chat = COALESCE($4, notify_chat),
                 notify_schedule = COALESCE($5, notify_schedule)
             WHERE team_id = $1 AND user_id = $2`,
            [req.params.teamId, req.user.id, familyLabel?.trim() ?? null, notifyChat ?? null, notifySchedule ?? null]
        );
        res.json({ success: true });
    } catch (error) {
        fail(res, 'Hub preferences', error);
    }
});

// How the team's reminders run
router.put('/api/teams/:teamId/hub/reminders', requireTeamAccess('coach'), async (req, res) => {
    const { timezone, remindersEnabled, onlyIfUnset } = req.body;
    if (timezone !== undefined && !isTimezone(timezone)) {
        return res.status(400).json({ success: false, error: 'Unknown time zone' });
    }
    if (remindersEnabled !== undefined && typeof remindersEnabled !== 'boolean') {
        return res.status(400).json({ success: false, error: 'remindersEnabled must be true or false' });
    }

    try {
        // onlyIfUnset is how a coach's device fills the zone in unasked. It must
        // not move a team because its coach opened the app on holiday.
        const { rows } = await pool.query(
            `UPDATE teams
             SET timezone = CASE WHEN $4 AND timezone IS NOT NULL THEN timezone ELSE COALESCE($2, timezone) END,
                 reminders_enabled = COALESCE($3, reminders_enabled)
             WHERE id = $1 RETURNING timezone, reminders_enabled`,
            [req.params.teamId, timezone ?? null, remindersEnabled ?? null, onlyIfUnset === true]
        );
        res.json({
            success: true,
            data: { timezone: rows[0].timezone, remindersEnabled: rows[0].reminders_enabled }
        });
    } catch (error) {
        fail(res, 'Reminder settings', error);
    }
});

/**
 * Who is going to what is still to come. A coach gets everyone; anyone else
 * only their own answer, since who is missing a game is a fact about a child.
 */
router.get('/api/teams/:teamId/replies', requireTeamAccess('family'), async (req, res) => {
    const seesAll = roleSatisfies(req.teamRole, 'coach');
    try {
        const { rows } = await pool.query(
            `SELECT f.id, tm.user_id, tm.role, r.going,
                    COALESCE(NULLIF(tm.family_label, ''), NULLIF(p.display_name, ''), 'A family') AS name
             FROM fixtures f
             JOIN team_members tm ON tm.team_id = f.team_id
             JOIN profiles p ON p.id = tm.user_id
             LEFT JOIN event_replies r ON r.fixture_id = f.id AND r.user_id = tm.user_id
                  AND ${REPLY_STANDS}
             WHERE f.team_id = $1 AND f.status = 'upcoming' AND f.game_date >= CURRENT_DATE - 1
               AND ($3 OR tm.user_id = $2)
             ORDER BY lower(COALESCE(NULLIF(tm.family_label, ''), p.display_name)), tm.user_id`,
            [req.params.teamId, req.user.id, seesAll]
        );
        const data = {};
        for (const { id, user_id: userId, role, going, name } of rows) {
            data[id] ??= seesAll ? { mine: null, people: [] } : { mine: null };
            if (userId === req.user.id) data[id].mine = going;
            // Coaches may answer, but are not chased for one
            if (seesAll && (going !== null || role === 'family')) data[id].people.push({ name, going });
        }
        res.json({ success: true, data });
    } catch (error) {
        fail(res, 'List replies', error);
    }
});

// Say whether you are going; null takes the answer back
router.put('/api/fixtures/:id/reply', requireAuth, async (req, res) => {
    const { going, gameDate, gameTime } = req.body;
    if (going !== null && typeof going !== 'boolean') {
        return res.status(400).json({ success: false, error: 'going must be true, false or null' });
    }
    if (typeof gameDate !== 'string' || typeof gameTime !== 'string') {
        return res.status(400).json({ success: false, error: 'gameDate and gameTime are required' });
    }

    try {
        const found = await pool.query('SELECT team_id FROM fixtures WHERE id = $1', [req.params.id]);
        if (found.rows.length === 0) {
            return res.status(404).json({ success: false, error: 'This event is no longer on the schedule' });
        }
        const teamId = found.rows[0].team_id;
        if (!roleSatisfies(await getTeamRole(teamId, req.user.id), 'family')) {
            return res.status(403).json({ success: false, error: 'No access' });
        }

        if (going === null) {
            await pool.query('DELETE FROM event_replies WHERE fixture_id = $1 AND user_id = $2', [req.params.id, req.user.id]);
        } else {
            // Compared with what was on their screen: a coach may have just moved it
            const { rowCount } = await pool.query(
                `INSERT INTO event_replies (fixture_id, user_id, going, game_date, game_time)
                 SELECT f.id, $2, $3, f.game_date, COALESCE(f.game_time, '') FROM fixtures f
                 WHERE f.id = $1 AND f.status = 'upcoming'
                   AND to_char(f.game_date, 'YYYY-MM-DD') = $4 AND COALESCE(f.game_time, '') = $5
                 ON CONFLICT (fixture_id, user_id) DO UPDATE
                 SET going = EXCLUDED.going, game_date = EXCLUDED.game_date,
                     game_time = EXCLUDED.game_time, replied_at = NOW()`,
                [req.params.id, req.user.id, going, gameDate, gameTime]
            );
            if (rowCount === 0) {
                return res.status(409).json({ success: false, error: 'This event has just changed. Check it and answer again.' });
            }
        }
        broadcast(teamId, 'replies');
        res.json({ success: true });
    } catch (error) {
        fail(res, 'Reply', error);
    }
});

// Live updates. See server/live.js for why this carries no content.
router.get('/api/teams/:teamId/stream', requireTeamAccess('family'), (req, res) => {
    openStream(req.params.teamId, req.user.id, req, res);
});

// Chat, newest page first in time order
router.get('/api/teams/:teamId/messages', requireTeamAccess('family'), async (req, res) => {
    const before = req.query.before === undefined ? null : Number(req.query.before);
    if (before !== null && !Number.isSafeInteger(before)) {
        return res.status(400).json({ success: false, error: 'before must be a message id' });
    }

    try {
        // One more than a page, to know whether there is another
        const { rows } = await pool.query(
            `${SELECT_MESSAGES}
             WHERE m.team_id = $1 AND ($2::bigint IS NULL OR m.id < $2)
             ORDER BY m.id DESC LIMIT ${PAGE_SIZE + 1}`,
            [req.params.teamId, before]
        );
        const page = rows.slice(0, PAGE_SIZE).reverse();
        res.json({
            success: true,
            data: page.map(m => mapMessage(m, req.user.id)),
            hasMore: rows.length > PAGE_SIZE
        });
    } catch (error) {
        fail(res, 'List messages', error);
    }
});

router.post('/api/teams/:teamId/messages', requireTeamAccess('family'), messageLimiter, async (req, res) => {
    const { clientId, announcement = false } = req.body;
    const body = typeof req.body.body === 'string' ? req.body.body.trim() : '';
    const { teamId } = req.params;

    if (!body || body.length > MAX_MESSAGE) {
        return res.status(400).json({ success: false, error: `A message must be 1 to ${MAX_MESSAGE} characters` });
    }
    if (typeof clientId !== 'string' || !clientId || clientId.length > 64) {
        return res.status(400).json({ success: false, error: 'clientId is required' });
    }
    if (announcement && !roleSatisfies(req.teamRole, 'coach')) {
        return res.status(403).json({ success: false, error: 'Only coaches can post announcements' });
    }

    try {
        const inserted = await pool.query(
            `INSERT INTO team_messages (team_id, user_id, client_id, body, is_announcement)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (team_id, user_id, client_id) DO NOTHING RETURNING id`,
            [teamId, req.user.id, clientId, body, Boolean(announcement)]
        );
        const { rows } = await pool.query(
            `${SELECT_MESSAGES} WHERE m.team_id = $1 AND m.user_id = $2 AND m.client_id = $3`,
            [teamId, req.user.id, clientId]
        );
        const message = rows[0];
        res.json({ success: true, data: mapMessage(message, req.user.id) });

        if (inserted.rows.length === 0) return;
        broadcast(teamId, 'messages');
        inBackground(announceMessage(teamId, message, req.user.id));
    } catch (error) {
        fail(res, 'Send message', error);
    }
});

async function announceMessage(teamId, message, senderId) {
    const { rows } = await pool.query('SELECT name FROM teams WHERE id = $1', [teamId]);
    const teamName = rows[0]?.name || 'Your team';
    const text = message.body.length > 180 ? `${message.body.slice(0, 179)}…` : message.body;
    const sender = message.display_name || 'Someone';
    // An announcement goes by the schedule setting: muting the chatter should
    // not mean missing the coach saying where to park.
    await notifyTeam(teamId, message.is_announcement ? 'schedule' : 'chat', () => ({
        title: message.is_announcement ? `📣 ${teamName}` : teamName,
        body: `${sender}: ${text}`,
        url: `/?hub=chat&team=${teamId}`,
        // Chat collapses into one notification; an announcement keeps its own
        tag: message.is_announcement ? `announcement-${message.id}` : `chat-${teamId}`
    }), { exceptUserId: senderId });
}

router.put('/api/teams/:teamId/messages/read', requireTeamAccess('family'), async (req, res) => {
    const lastId = Number(req.body.lastId);
    if (!Number.isSafeInteger(lastId) || lastId < 0) {
        return res.status(400).json({ success: false, error: 'lastId must be a message id' });
    }
    try {
        // GREATEST: a second device further behind must not mark them unread.
        // LEAST: an id from the future would mark ones not yet written as read.
        await pool.query(
            `UPDATE team_members
             SET last_read_message_id = GREATEST(last_read_message_id, LEAST($3::bigint,
                 (SELECT COALESCE(MAX(id), 0) FROM team_messages WHERE team_id = $1)))
             WHERE team_id = $1 AND user_id = $2`,
            [req.params.teamId, req.user.id, lastId]
        );
        res.json({ success: true });
    } catch (error) {
        fail(res, 'Mark read', error);
    }
});

// Your own message, or anybody's if you coach
router.delete('/api/teams/:teamId/messages/:messageId', requireTeamAccess('family'), async (req, res) => {
    const messageId = Number(req.params.messageId);
    if (!Number.isSafeInteger(messageId)) {
        return res.status(400).json({ success: false, error: 'Unknown message' });
    }
    try {
        // The words go; only that there was a message stays
        const { rows } = await pool.query(
            `UPDATE team_messages SET deleted_at = NOW(), body = ''
             WHERE id = $1 AND team_id = $2 AND ($3 OR user_id = $4) RETURNING id`,
            [messageId, req.params.teamId, roleSatisfies(req.teamRole, 'coach'), req.user.id]
        );
        if (rows.length === 0) {
            return res.status(403).json({ success: false, error: 'You can only remove your own messages' });
        }
        broadcast(req.params.teamId, 'messages');
        res.json({ success: true });
    } catch (error) {
        fail(res, 'Remove message', error);
    }
});

// Takes away the line a removed message leaves. Only an owner, and only once
// it has been removed: the line is how the team knows something was taken down.
router.delete('/api/teams/:teamId/messages/:messageId/line', requireTeamAccess('owner'), async (req, res) => {
    const messageId = Number(req.params.messageId);
    if (!Number.isSafeInteger(messageId)) {
        return res.status(400).json({ success: false, error: 'Unknown message' });
    }
    try {
        const { rowCount } = await pool.query(
            'DELETE FROM team_messages WHERE id = $1 AND team_id = $2 AND deleted_at IS NOT NULL',
            [messageId, req.params.teamId]
        );
        if (rowCount === 0) {
            return res.status(404).json({ success: false, error: 'No removed message to clear' });
        }
        broadcast(req.params.teamId, 'messages');
        res.json({ success: true });
    } catch (error) {
        fail(res, 'Clear removed message', error);
    }
});

// The link families join by. The same one until it expires or is reset.
router.post('/api/teams/:teamId/family-link', requireTeamAccess('owner'), async (req, res) => {
    try {
        const { rows } = await pool.query(
            `INSERT INTO team_family_links AS l (team_id, token, expires_at, created_by)
             VALUES ($1, $2, NOW() + INTERVAL '${FAMILY_LINK_DAYS} days', $3)
             ON CONFLICT (team_id) DO UPDATE
             SET token = CASE WHEN $4 OR l.expires_at < NOW() THEN EXCLUDED.token ELSE l.token END,
                 expires_at = EXCLUDED.expires_at,
                 created_by = EXCLUDED.created_by
             RETURNING token, expires_at`,
            [
                req.params.teamId,
                crypto.randomBytes(24).toString('base64url'),
                req.user.id,
                req.body?.reset === true
            ]
        );
        const origin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        res.json({
            success: true,
            data: { url: `${origin}/?invite=${rows[0].token}`, expiresAt: rows[0].expires_at }
        });
    } catch (error) {
        fail(res, 'Family link', error);
    }
});

// Notifications on this device
router.get('/api/push/key', requireAuth, async (req, res) => {
    try {
        res.json({ success: true, data: (await getPushKeys()).publicKey });
    } catch (error) {
        fail(res, 'Push key', error);
    }
});

router.post('/api/push/subscriptions', requireAuth, async (req, res) => {
    const { endpoint, keys } = req.body;
    const isKey = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
    if (typeof endpoint !== 'string' || endpoint.length > 1000 || !isPushEndpoint(endpoint)
        || !isKey(keys?.p256dh) || !isKey(keys?.auth)) {
        return res.status(400).json({ success: false, error: 'Not a push subscription this server can use' });
    }
    try {
        // A phone handed to another account takes its notifications with it
        await pool.query(
            `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4)
             ON CONFLICT (endpoint) DO UPDATE
             SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
            [req.user.id, endpoint, keys.p256dh, keys.auth]
        );
        res.json({ success: true });
    } catch (error) {
        fail(res, 'Push subscribe', error);
    }
});

router.post('/api/push/unsubscribe', requireAuth, async (req, res) => {
    try {
        await pool.query(
            'DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2',
            [String(req.body.endpoint || ''), req.user.id]
        );
        res.json({ success: true });
    } catch (error) {
        fail(res, 'Push unsubscribe', error);
    }
});

export default router;
