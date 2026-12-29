/**
 * Joining a team by name, and taking that to another device
 */

import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import pool from '../db.js';
import { requireAuth } from '../middleware.js';
import { CODE_MINUTES, MAX_NAME, cleanName, hashCode, isNameTaken, newCode, signInGuest } from '../guests.js';

const router = Router();

/** By address. A whole team may join from one sideline's wifi. */
const joinLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many people have joined from here. Try again in 15 minutes.' }
});

const codeLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many tries. Wait 15 minutes, then get a new code.' }
});

// Join by the family link with a name and no account. A coach's invite is not
// looked up here at all: it opens the ratings, and needs a Google sign-in.
router.post('/api/invites/:token/join', joinLimiter, async (req, res) => {
    if (req.user) {
        return res.status(409).json({ success: false, error: 'You are already signed in' });
    }
    const name = cleanName(req.body.name);
    if (!name) {
        return res.status(400).json({ success: false, error: `Enter a name of up to ${MAX_NAME} characters` });
    }

    let client;
    try {
        client = await pool.connect();
        await client.query('BEGIN');
        // Locked, so two people cannot take one name at the same moment
        const link = await client.query(
            'SELECT team_id FROM team_family_links WHERE token = $1 AND expires_at > NOW() FOR UPDATE',
            [req.params.token]
        );
        if (link.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, error: 'This link has expired. Ask your coach for a new one.' });
        }
        const teamId = link.rows[0].team_id;
        if (await isNameTaken(client, teamId, name)) {
            await client.query('ROLLBACK');
            return res.status(409).json({
                success: false,
                error: 'Someone on the team already uses that name. If it is you, get a code from your other device. If not, add your first name.'
            });
        }
        const { rows } = await client.query(
            'INSERT INTO profiles (display_name, is_guest) VALUES ($1, TRUE) RETURNING *',
            [name]
        );
        // The chat so far is read, as for anyone joining by this link
        await client.query(
            `INSERT INTO team_members (team_id, user_id, role, joined_at, family_label, last_read_message_id)
             VALUES ($1, $2, 'family', NOW(), $3,
                     (SELECT COALESCE(MAX(id), 0) FROM team_messages WHERE team_id = $1))`,
            [teamId, rows[0].id, name]
        );
        await client.query('COMMIT');
        await signInGuest(req, rows[0]);
        res.json({ success: true, data: { teamId } });
    } catch (error) {
        try {
            await client?.query('ROLLBACK');
        } catch (rollbackError) {
            console.error('Rollback failed after join error:', rollbackError);
        }
        console.error('Join by name error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    } finally {
        client?.release();
    }
});

// Guests only. For a Google account this would be a second, weaker way in.
router.post('/api/guest/code', requireAuth, async (req, res) => {
    if (!req.user.is_guest) {
        return res.status(403).json({ success: false, error: 'Sign in with Google on your other device' });
    }
    try {
        const code = newCode();
        await pool.query(
            `INSERT INTO guest_codes (user_id, code_hash, expires_at)
             VALUES ($1, $2, NOW() + INTERVAL '${CODE_MINUTES} minutes')
             ON CONFLICT (user_id) DO UPDATE
             SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at`,
            [req.user.id, hashCode(code)]
        );
        res.json({ success: true, data: { code, minutes: CODE_MINUTES } });
    } catch (error) {
        console.error('Guest code error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

router.post('/api/guest/redeem', codeLimiter, async (req, res) => {
    if (req.user) {
        return res.status(409).json({ success: false, error: 'You are already signed in' });
    }
    try {
        // Deleting it is what spends it, so two devices cannot share one
        const { rows } = await pool.query(
            `WITH spent AS (
                 DELETE FROM guest_codes WHERE code_hash = $1 AND expires_at > NOW() RETURNING user_id
             )
             SELECT p.* FROM profiles p JOIN spent ON spent.user_id = p.id WHERE p.is_guest`,
            [hashCode(req.body.code ?? '')]
        );
        if (rows.length === 0) {
            return res.status(404).json({ success: false, error: 'That code is wrong or has expired. Get a new one.' });
        }
        await signInGuest(req, rows[0]);
        res.json({ success: true });
    } catch (error) {
        console.error('Redeem code error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

export default router;
