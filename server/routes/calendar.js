/**
 * The calendar each member can subscribe to
 */

import { Router } from 'express';
import crypto from 'node:crypto';
import pool from '../db.js';
import { requireTeamAccess } from '../middleware.js';
import { buildCalendar } from '../calendar.js';

const router = Router();

// Your own address on this team. The same one until you ask for another.
router.post('/api/teams/:teamId/calendar', requireTeamAccess('family'), async (req, res) => {
    try {
        const { rows } = await pool.query(
            `UPDATE team_members
             SET calendar_token = CASE WHEN $4 THEN $3 ELSE COALESCE(calendar_token, $3) END
             WHERE team_id = $1 AND user_id = $2 RETURNING calendar_token`,
            [req.params.teamId, req.user.id, crypto.randomBytes(24).toString('base64url'), req.body?.reset === true]
        );
        const origin = process.env.APP_URL || `${req.protocol}://${req.get('host')}`;
        res.json({ success: true, data: { url: `${origin}/api/calendar/${rows[0].calendar_token}.ics` } });
    } catch (error) {
        console.error('Calendar link error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

// What the calendar app fetches. It cannot sign in: the address is the key.
router.get('/api/calendar/:token.ics', async (req, res) => {
    try {
        const found = await pool.query(
            `SELECT t.id, t.name, t.timezone, t.age_division, tm.user_id
             FROM team_members tm JOIN teams t ON t.id = tm.team_id
             WHERE tm.calendar_token = $1 AND tm.joined_at IS NOT NULL`,
            [req.params.token]
        );
        const team = found.rows[0];
        if (!team) return res.status(404).type('text/plain').send('This calendar is no longer available.');

        // Last season's games may stay in the calendar; years of them need not
        const { rows } = await pool.query(
            `SELECT * FROM fixtures WHERE team_id = $1 AND game_date > CURRENT_DATE - 180
             ORDER BY game_date, game_time, id`,
            [team.id]
        );
        res.set('Cache-Control', 'private, no-cache');
        res.type('text/calendar').send(buildCalendar(team, rows, team.user_id));
    } catch (error) {
        // Not an empty calendar, which would take every game off the phone
        console.error('Calendar error:', error);
        res.status(500).type('text/plain').send('Internal server error');
    }
});

export default router;
