/**
 * Web push: notifications on the phones of a team.
 */

import * as webpush from 'web-push';
import pool from './db.js';

/**
 * The push services browsers use. A subscription is an address the server will
 * POST to and it comes from the client, so anything not on this list is refused:
 * otherwise any signed-in user could aim the server at hosts of their choosing.
 */
const PUSH_HOSTS = [
    'fcm.googleapis.com',
    'push.services.mozilla.com',
    'push.apple.com',
    'notify.windows.com'
];

export function isPushEndpoint(endpoint) {
    try {
        const url = new URL(endpoint);
        return url.protocol === 'https:' && !url.port
            && PUSH_HOSTS.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`));
    } catch {
        return false;
    }
}

let keysPromise = null;

/** The signing keys, made on first use so there is nothing to configure. */
export function getPushKeys() {
    if (!keysPromise) {
        keysPromise = loadKeys().catch((error) => {
            keysPromise = null;
            throw error;
        });
    }
    return keysPromise;
}

async function loadKeys() {
    const read = () => pool.query('SELECT public_key, private_key FROM push_keys');
    let { rows } = await read();
    if (rows.length === 0) {
        const made = webpush.generateVAPIDKeys();
        // Read back rather than used: another process may have got there first
        await pool.query(
            `INSERT INTO push_keys (public_key, private_key) VALUES ($1, $2)
             ON CONFLICT (id) DO NOTHING`,
            [made.publicKey, made.privateKey]
        );
        ({ rows } = await read());
    }
    return { publicKey: rows[0].public_key, privateKey: rows[0].private_key };
}

/** The contact a push service is given: the site, never a person's address. */
function vapidSubject() {
    const url = process.env.APP_URL || '';
    return url.startsWith('https://') ? url : 'https://shinguard.app';
}

/** The member columns a notification may be switched off by. */
const PREFERENCE_COLUMNS = { chat: 'notify_chat', schedule: 'notify_schedule' };

/**
 * Sends to every device of everyone on a team who wants this kind of message.
 *
 * `messageFor(userId)` builds what each person sees, so whoever is bringing the
 * snack can be told so. Returns how many devices were reached.
 */
export async function notifyTeam(teamId, kind, messageFor, { exceptUserId = null, coachesOnly = false, send = sendOne } = {}) {
    const column = PREFERENCE_COLUMNS[kind];
    const { rows } = await pool.query(
        `SELECT ps.id, ps.user_id, ps.endpoint, ps.p256dh, ps.auth
         FROM push_subscriptions ps
         JOIN team_members tm ON tm.user_id = ps.user_id
         WHERE tm.team_id = $1 AND tm.joined_at IS NOT NULL AND tm.${column}
           AND ($2::uuid IS NULL OR ps.user_id <> $2)
           AND (NOT $3 OR tm.role IN ('coach', 'owner'))`,
        [teamId, exceptUserId, coachesOnly]
    );
    if (rows.length === 0) return 0;

    const keys = await getPushKeys();
    const results = await Promise.all(rows.map(async (sub) => {
        try {
            await send(sub, JSON.stringify(messageFor(sub.user_id)), keys);
            return true;
        } catch (error) {
            // The phone was wiped, or notifications were turned off for the site
            if (error.statusCode === 404 || error.statusCode === 410) {
                await pool.query('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
            } else {
                console.error('Push failed:', error.statusCode || error.message);
            }
            return false;
        }
    }));
    return results.filter(Boolean).length;
}

function sendOne(sub, payload, keys) {
    return webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        payload,
        {
            vapidDetails: { subject: vapidSubject(), ...keys },
            // A reminder that turns up a day late is worse than none
            TTL: 4 * 60 * 60,
            urgency: 'high',
            timeout: 10 * 1000
        }
    );
}

/** For routes: the reply never waits on, or fails because of, a notification. */
export function inBackground(promise) {
    Promise.resolve(promise).catch(error => console.error('Notification error:', error));
}
