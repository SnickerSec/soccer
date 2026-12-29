/**
 * Reminders before a game or practice, and word of a change to one.
 *
 * Two reminders go out: a day ahead, while there is still time to buy oranges,
 * and two hours ahead.
 */

import pool from './db.js';
import { toDateOnly } from './date.js';
import { notifyTeam } from './push.js';
import { dateInZone, eventStart, formatClock } from './event-time.js';

const HOUR = 60 * 60 * 1000;
const EVERY_MINUTE = 60 * 1000;

/**
 * Which reminder, if any, is due now.
 *
 * Windows rather than moments, so one missed while the server restarted still
 * goes out. The day-ahead one closes four hours before, by which time the
 * two-hour one is about to say the same thing.
 */
export function dueReminder({ startsAt, timed }, now) {
    const left = startsAt.getTime() - now.getTime();
    if (left <= 24 * HOUR && left > 4 * HOUR) return 'day';
    if (timed && left <= 2 * HOUR && left > 0) return 'soon';
    return null;
}

/** Whether reply `r` was to the date and time fixture `f` has now. */
export const REPLY_STANDS = `r.game_date = f.game_date AND r.game_time = COALESCE(f.game_time, '')`;

/** The families who have not said whether they are going. */
async function unanswered(fixtureId) {
    const { rows } = await pool.query(
        `SELECT tm.user_id FROM fixtures f JOIN team_members tm ON tm.team_id = f.team_id
         WHERE f.id = $1 AND tm.role = 'family' AND NOT EXISTS (
             SELECT 1 FROM event_replies r
             WHERE r.fixture_id = f.id AND r.user_id = tm.user_id AND ${REPLY_STANDS})`,
        [fixtureId]
    );
    return new Set(rows.map(row => row.user_id));
}

/** Records a reminder as sent. False if it already was. */
async function claim(fixtureId, kind, startsAt) {
    const { rows } = await pool.query(
        `INSERT INTO event_reminders (fixture_id, kind, starts_at) VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING RETURNING fixture_id`,
        [fixtureId, kind, startsAt]
    );
    return rows.length > 0;
}

const eventName = row => (row.event_type === 'practice' ? 'Practice' : `Game vs ${row.opponent}`);

/** 'Today', 'Tomorrow' or 'Sat, Sep 12', as the team's calendar reads it. */
export function dayWord(date, zone, now) {
    const today = dateInZone(now, zone);
    if (date === today) return 'Today';
    const dayAfter = new Date(`${today}T00:00:00Z`);
    dayAfter.setUTCDate(dayAfter.getUTCDate() + 1);
    if (date === dayAfter.toISOString().slice(0, 10)) return 'Tomorrow';
    return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC'
    });
}

function whenAndWhere(row, zone, now) {
    const when = [dayWord(toDateOnly(row.game_date), zone, now), formatClock(row.game_time)]
        .filter(Boolean).join(' ');
    return [when, row.location].filter(Boolean).join(' · ');
}

const eventLink = row => `/?hub=events&team=${row.team_id}`;

/** What one person's reminder says; whoever has a duty is told that first. */
export function reminderMessage(row, zone, now, userId, { ask = false } = {}) {
    const lines = [whenAndWhere(row, zone, now)];
    let hasDuty = false;
    if (row.event_type !== 'practice') {
        const mine = [];
        if (row.snack_user_id === userId) mine.push('the snack');
        if (row.fruit_user_id === userId) mine.push('the halftime fruit');
        hasDuty = mine.length > 0;
        if (hasDuty) {
            lines.unshift(`You're bringing ${mine.join(' and ')}.`);
        } else {
            lines.push(row.snack_parent ? `Snack: ${row.snack_parent}` : 'Nobody has the snack yet');
        }
        if (row.jersey_color) lines.push(`Jersey: ${row.jersey_color}`);
    }
    // Whoever is bringing something has as good as said so
    if (ask && !hasDuty) lines.push('Are you going? Tap to answer.');
    return {
        title: `${row.team_name}: ${eventName(row)}`,
        body: lines.join('\n'),
        url: eventLink(row),
        tag: `event-${row.id}`
    };
}

/** Sends whatever is due. Returns how many events were reminded about. */
export async function sendDueReminders({ now = new Date(), notify = notifyTeam } = {}) {
    // Wide by a day each side; the exact moment is worked out per time zone
    const { rows } = await pool.query(
        `SELECT f.*, t.name AS team_name, t.timezone
         FROM fixtures f JOIN teams t ON t.id = f.team_id
         WHERE f.status = 'upcoming' AND t.reminders_enabled AND t.timezone IS NOT NULL
           AND f.game_date BETWEEN ($1::timestamptz)::date - 1 AND ($1::timestamptz)::date + 2`,
        [now]
    );

    let sent = 0;
    for (const row of rows) {
        // One bad row must not cost every other team its reminder
        try {
            const start = eventStart(row, row.timezone);
            const kind = dueReminder(start, now);
            if (!kind || !await claim(row.id, kind, start.startsAt)) continue;
            // Two hours ahead is too late for the answer to help
            const toAsk = kind === 'day' ? await unanswered(row.id) : new Set();
            await notify(row.team_id, 'schedule',
                userId => reminderMessage(row, row.timezone, now, userId, { ask: toAsk.has(userId) }));
            sent++;
        } catch (error) {
            console.error('Reminder error:', error);
        }
    }
    return sent;
}

/** What a change to an event is worth telling everyone about, or null. */
export function describeChange(before, after) {
    if (before.status !== after.status) {
        if (after.status === 'canceled') return 'canceled';
        if (before.status === 'canceled' && after.status === 'upcoming') return 'back on';
        return null;
    }
    if (after.status !== 'upcoming') return null;
    if (toDateOnly(before.game_date) !== toDateOnly(after.game_date)
        || (before.game_time || '') !== (after.game_time || '')) return 'new time';
    if ((before.location || '') !== (after.location || '')) return 'new location';
    return null;
}

/** Tells the team an event was called off or moved. Not about ones long gone. */
export async function notifyEventChange(before, after, actorId, { now = new Date(), notify = notifyTeam } = {}) {
    const change = describeChange(before, after);
    if (!change) return false;

    const { rows } = await pool.query('SELECT name, timezone FROM teams WHERE id = $1', [after.team_id]);
    const team = rows[0];
    if (!team) return false;
    const zone = team.timezone || 'UTC';
    const start = eventStart(after, zone);
    const day = 24 * HOUR;
    if (start.startsAt.getTime() < now.getTime() - (team.timezone ? 0 : day)) return false;

    // This says when it is, so the day-ahead reminder a minute from now need not
    const kind = team.timezone && after.status === 'upcoming' && dueReminder(start, now);
    if (kind) await claim(after.id, kind, start.startsAt);

    await notify(after.team_id, 'schedule', () => ({
        title: change === 'canceled'
            ? `CANCELED: ${eventName(after)}`
            : `${eventName(after)}: ${change}`,
        body: [
            team.name,
            whenAndWhere(after, zone, now),
            // A new time voids the answers given to the old one
            change === 'new time' && 'Are you going? Tap to answer.'
        ].filter(Boolean).join('\n'),
        url: eventLink(after),
        tag: `event-${after.id}`
    }), { exceptUserId: actorId });
    return true;
}

/** Checks every minute. Returns a function that stops it. */
export function scheduleReminders({ intervalMs = EVERY_MINUTE } = {}) {
    let running = false;
    const run = async () => {
        if (running) return;
        running = true;
        try {
            await sendDueReminders();
        } catch (error) {
            console.error('Reminders: check failed:', error.message);
        } finally {
            running = false;
        }
    };
    run();
    const timer = setInterval(run, intervalMs);
    timer.unref?.();
    return () => clearInterval(timer);
}
