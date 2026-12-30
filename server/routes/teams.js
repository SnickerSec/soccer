/**
 * Team routes
 */

import { Router } from 'express';
import crypto from 'node:crypto';
import pool from '../db.js';
import { requireAuth, requireTeamAccess, ROLE_HIERARCHY } from '../middleware.js';
import { broadcast } from '../live.js';
import { releaseDuties } from '../duties.js';

const router = Router();

// List user's teams
router.get('/api/teams', requireAuth, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT t.*, tm.role
             FROM teams t
             JOIN team_members tm ON tm.team_id = t.id
             WHERE tm.user_id = $1 AND tm.joined_at IS NOT NULL
             ORDER BY t.created_at DESC`,
            [req.user.id]
        );

        const teams = result.rows.map(t => ({
            id: t.id,
            name: t.name,
            ageDivision: t.age_division,
            createdBy: t.created_by,
            createdAt: t.created_at,
            role: t.role
        }));

        res.json({ success: true, data: teams });
    } catch (error) {
        console.error('List teams error:', error);
        res.status(500).json({ success: false, error: 'Failed to list teams' });
    }
});

// Create team
router.post('/api/teams', requireAuth, async (req, res) => {
    try {
        const { name, ageDivision } = req.body;

        // A guest has nothing to sign back in with, and a team needs its owner
        if (req.user.is_guest) {
            return res.status(403).json({ success: false, error: 'To create a team, sign out and sign in with Google' });
        }

        if (!name || typeof name !== 'string' || name.trim().length === 0 || name.length > 255) {
            return res.status(400).json({ success: false, error: 'Team name is required and must be under 255 characters' });
        }

        const result = await pool.query(
            `INSERT INTO teams (name, age_division, created_by)
             VALUES ($1, $2, $3)
             RETURNING *`,
            [name, ageDivision || '10U', req.user.id]
        );

        const team = result.rows[0];
        res.json({
            success: true,
            data: {
                id: team.id,
                name: team.name,
                ageDivision: team.age_division,
                createdBy: team.created_by,
                createdAt: team.created_at,
                role: 'owner'
            }
        });
    } catch (error) {
        console.error('Create team error:', error);
        res.status(500).json({ success: false, error: 'Failed to create team' });
    }
});

// Update team
router.put('/api/teams/:id', requireTeamAccess('owner'), async (req, res) => {
    try {
        const { name, ageDivision } = req.body;

        if (name !== undefined && (typeof name !== 'string' || name.trim().length === 0 || name.length > 255)) {
            return res.status(400).json({ success: false, error: 'Team name must be a non-empty string under 255 characters' });
        }

        await pool.query(
            `UPDATE teams SET name = COALESCE($1, name), age_division = COALESCE($2, age_division)
             WHERE id = $3`,
            [name, ageDivision, req.params.id]
        );

        res.json({ success: true });
    } catch (error) {
        console.error('Update team error:', error);
        res.status(500).json({ success: false, error: 'Failed to update team' });
    }
});

// Delete team
router.delete('/api/teams/:id', requireTeamAccess('owner'), async (req, res) => {
    try {
        await pool.query('DELETE FROM teams WHERE id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (error) {
        console.error('Delete team error:', error);
        res.status(500).json({ success: false, error: 'Failed to delete team' });
    }
});

// List team members
router.get('/api/teams/:teamId/members', requireTeamAccess('viewer'), async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT tm.id, tm.role, tm.joined_at,
                    p.id as user_id, p.email, p.display_name, p.avatar_url, p.is_guest, tm.family_label
             FROM team_members tm
             LEFT JOIN profiles p ON p.id = tm.user_id
             WHERE tm.team_id = $1 AND tm.joined_at IS NOT NULL
             ORDER BY tm.role ASC`,
            [req.params.teamId]
        );

        const members = result.rows.map(m => ({
            id: m.id,
            role: m.role,
            joinedAt: m.joined_at,
            userId: m.user_id,
            email: m.email,
            displayName: m.display_name,
            avatarUrl: m.avatar_url,
            isGuest: Boolean(m.is_guest),
            familyLabel: m.family_label || ''
        }));

        res.json({ success: true, data: members });
    } catch (error) {
        console.error('List members error:', error);
        res.status(500).json({ success: false, error: 'Failed to list members' });
    }
});

// Generate team invite
router.post('/api/teams/:teamId/invite', requireTeamAccess('owner'), async (req, res) => {
    try {
        const { role = 'coach', expiresInDays = 7 } = req.body;

        const allowedRoles = ['coach', 'viewer'];
        if (!allowedRoles.includes(role)) {
            return res.status(400).json({ success: false, error: 'Role must be coach or viewer' });
        }

        const days = Math.floor(Number(expiresInDays));
        if (!Number.isFinite(days) || days < 1 || days > 30) {
            return res.status(400).json({ success: false, error: 'expiresInDays must be between 1 and 30' });
        }

        const token = generateToken();

        await pool.query(
            `INSERT INTO team_members (team_id, role, invite_token, invite_expires_at, invited_by)
             VALUES ($1, $2, $3, NOW() + $4::interval, $5)`,
            [req.params.teamId, role, token, `${days} days`, req.user.id]
        );

        const url = `${process.env.APP_URL || req.protocol + '://' + req.get('host')}/?invite=${encodeURIComponent(token)}`;

        res.json({ success: true, data: { token, url } });
    } catch (error) {
        console.error('Generate invite error:', error);
        res.status(500).json({ success: false, error: 'Failed to generate invite' });
    }
});

// Remove a team member
/**
 * Removes a member from a team.
 *
 * The last owner cannot be removed. Every administrative route on a team —
 * rename, invite, remove, and delete — requires owner, and no route grants the
 * role, so a team with none is unadministrable and cannot even be deleted. It
 * stays in every member's list with the roster and season history inside.
 *
 * The UI never offered the button for an owner row, which is not the same as
 * the server refusing it.
 */
router.delete('/api/teams/:teamId/members/:memberId', requireTeamAccess('owner'), async (req, res) => {
    const { teamId, memberId } = req.params;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // FOR UPDATE holds the row, so two owners removing each other at once
        // cannot both see an owner remaining and both proceed.
        const target = await client.query(
            'SELECT role, user_id FROM team_members WHERE id = $1 AND team_id = $2 FOR UPDATE',
            [memberId, teamId]
        );

        if (target.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, error: 'Member not found' });
        }

        if (target.rows[0].role === 'owner') {
            // Lock the parent team row so concurrent owner removals cannot both
            // proceed and empty the team.
            await client.query(
                'SELECT id FROM teams WHERE id = $1 FOR UPDATE',
                [teamId]
            );

            const owners = await client.query(
                `SELECT count(*)::int AS count FROM team_members
                 WHERE team_id = $1 AND role = 'owner' AND joined_at IS NOT NULL`,
                [teamId]
            );

            if (owners.rows[0].count <= 1) {
                await client.query('ROLLBACK');
                return res.status(409).json({
                    success: false,
                    error: 'A team must keep one owner. Make someone else an owner first, or delete the team.'
                });
            }
        }

        await client.query(
            'DELETE FROM team_members WHERE id = $1 AND team_id = $2',
            [memberId, teamId]
        );
        const released = await releaseDuties(client, teamId, target.rows[0].user_id);

        await client.query('COMMIT');
        if (released > 0) broadcast(teamId, 'schedule');
        res.json({ success: true });
    } catch (error) {
        // A failed BEGIN would make ROLLBACK throw too, and that would escape
        // the handler and leave the request hanging.
        try {
            await client.query('ROLLBACK');
        } catch (rollbackError) {
            console.error('Rollback failed after remove member error:', rollbackError);
        }
        console.error('Remove member error:', error);
        res.status(500).json({ success: false, error: 'Failed to remove member' });
    } finally {
        client.release();
    }
});

// Change what a member may do, including making them an owner
router.put('/api/teams/:teamId/members/:memberId/role', requireTeamAccess('owner'), async (req, res) => {
    const { teamId, memberId } = req.params;
    const role = req.body?.role;
    if (typeof role !== 'string' || !Object.hasOwn(ROLE_HIERARCHY, role)) {
        return res.status(400).json({ success: false, error: 'Unknown role' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Same order of locks as removing a member: the row, then the team
        const target = await client.query(
            `SELECT tm.role, p.is_guest
             FROM team_members tm
             JOIN profiles p ON p.id = tm.user_id
             WHERE tm.id = $1 AND tm.team_id = $2 AND tm.joined_at IS NOT NULL
             FOR UPDATE OF tm`,
            [memberId, teamId]
        );

        if (target.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, error: 'Member not found' });
        }

        // The other roles read ratings and evaluations, so they need a known person
        if (target.rows[0].is_guest && role !== 'family') {
            await client.query('ROLLBACK');
            return res.status(403).json({
                success: false,
                error: 'They joined by name. They need to sign in with Google to be more than family.'
            });
        }

        if (target.rows[0].role === 'owner' && role !== 'owner') {
            // Two owners demoting each other must not leave the team with none
            await client.query('SELECT id FROM teams WHERE id = $1 FOR UPDATE', [teamId]);
            const owners = await client.query(
                `SELECT count(*)::int AS count FROM team_members
                 WHERE team_id = $1 AND role = 'owner' AND joined_at IS NOT NULL`,
                [teamId]
            );
            if (owners.rows[0].count <= 1) {
                await client.query('ROLLBACK');
                return res.status(409).json({
                    success: false,
                    error: 'A team must keep one owner. Make someone else an owner first.'
                });
            }
        }

        await client.query('UPDATE team_members SET role = $1 WHERE id = $2', [role, memberId]);
        await client.query('COMMIT');
        res.json({ success: true, data: { id: memberId, role } });
    } catch (error) {
        try {
            await client.query('ROLLBACK');
        } catch (rollbackError) {
            console.error('Rollback failed after change role error:', rollbackError);
        }
        console.error('Change role error:', error);
        res.status(500).json({ success: false, error: 'Failed to change the role' });
    } finally {
        client.release();
    }
});

/**
 * Leaves a team.
 *
 * Membership was one-way: an invite could be accepted but not undone, and only
 * an owner could remove anyone — so a coach who joined the wrong team was on it
 * for good. Any member can drop their own row; the last owner still cannot,
 * for the reason above.
 */
router.delete('/api/teams/:teamId/membership', requireTeamAccess('family'), async (req, res) => {
    const { teamId } = req.params;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const own = await client.query(
            `SELECT id, role FROM team_members
             WHERE team_id = $1 AND user_id = $2 AND joined_at IS NOT NULL
             FOR UPDATE`,
            [teamId, req.user.id]
        );

        if (own.rows.length === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ success: false, error: 'Not a member of this team' });
        }

        if (own.rows[0].role === 'owner') {
            // Lock the parent team row so concurrent owner leaves cannot both
            // proceed and empty the team.
            await client.query(
                'SELECT id FROM teams WHERE id = $1 FOR UPDATE',
                [teamId]
            );

            const owners = await client.query(
                `SELECT count(*)::int AS count FROM team_members
                 WHERE team_id = $1 AND role = 'owner' AND joined_at IS NOT NULL`,
                [teamId]
            );

            if (owners.rows[0].count <= 1) {
                await client.query('ROLLBACK');
                return res.status(409).json({
                    success: false,
                    error: 'You are the only owner. Make someone else an owner first, or delete the team.'
                });
            }
        }

        await client.query('DELETE FROM team_members WHERE id = $1', [own.rows[0].id]);
        const released = await releaseDuties(client, teamId, req.user.id);

        await client.query('COMMIT');
        if (released > 0) broadcast(teamId, 'schedule');
        res.json({ success: true });
    } catch (error) {
        try {
            await client.query('ROLLBACK');
        } catch (rollbackError) {
            console.error('Rollback failed after leave team error:', rollbackError);
        }
        console.error('Leave team error:', error);
        res.status(500).json({ success: false, error: 'Failed to leave team' });
    } finally {
        client.release();
    }
});

function generateToken() {
    return crypto.randomBytes(24).toString('base64url');
}

export default router;
