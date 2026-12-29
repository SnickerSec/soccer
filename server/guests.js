/**
 * Guests: parents who joined by name, without a Google account.
 *
 * A guest is a profile like any other, so everything that checks membership
 * works on them unchanged. What differs is that the session is all they have:
 * there is no signing in again. So theirs is long, and a code carries it to
 * another device.
 */

import crypto from 'node:crypto';

export const MAX_NAME = 60;
export const CODE_MINUTES = 30;

/** Longer than a season, and the most a browser will keep a cookie. */
const GUEST_SESSION_MS = 400 * 24 * 60 * 60 * 1000;

/** No 0/O, 1/I/L or U: these are read off one screen and typed into another. */
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 8;

/** The name as stored, or null. Invisible characters would let two look alike. */
export function cleanName(value) {
    if (typeof value !== 'string') return null;
    const name = value.normalize('NFKC').replace(/\p{C}/gu, '').replace(/\s+/g, ' ').trim();
    return name && name.length <= MAX_NAME ? name : null;
}

/** Nobody vouches for a guest's name, so at least it cannot be a teammate's. */
export async function isNameTaken(db, teamId, name, exceptUserId = null) {
    const { rows } = await db.query(
        `SELECT 1 FROM team_members tm JOIN profiles p ON p.id = tm.user_id
         WHERE tm.team_id = $1 AND tm.joined_at IS NOT NULL
           AND ($3::uuid IS NULL OR tm.user_id <> $3)
           AND LOWER($2) IN (LOWER(p.display_name), LOWER(tm.family_label))
         LIMIT 1`,
        [teamId, name, exceptUserId]
    );
    return rows.length > 0;
}

export function newCode() {
    return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
}

/** What is stored: the code itself opens the account, so it is not kept. */
export function hashCode(code) {
    const typed = String(code).toUpperCase().replace(/[^0-9A-Z]/g, '');
    return crypto.createHash('sha256').update(typed).digest('hex');
}

/** Signs a guest in for the season. Passport gives them a new session id. */
export async function signInGuest(req, profile) {
    await new Promise((resolve, reject) => {
        req.login(profile, (error) => (error ? reject(error) : resolve()));
    });
    req.session.cookie.maxAge = GUEST_SESSION_MS;
    await new Promise((resolve, reject) => {
        req.session.save((error) => (error ? reject(error) : resolve()));
    });
}
