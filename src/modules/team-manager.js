/**
 * Team Manager Module
 * Handles team sharing, invitations, and member management
 */

import { api, getUser } from './api-client.js';
import { getTeams, createTeam, updateTeam, deleteTeam } from './cloud-storage.js';

/**
 * Get team members for a team
 */
export async function getTeamMembers(teamId) {
    try {
        return await api.get(`/api/teams/${teamId}/members`);
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Generate an invite link for a team
 */
export async function generateInviteLink(teamId, role = 'coach') {
    try {
        return await api.post(`/api/teams/${teamId}/invite`, { role });
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Get invite info from a token
 */
export async function getInviteInfo(token) {
    try {
        return await api.get(`/api/invites/${encodeURIComponent(token)}`);
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Accept a team invite
 */
export async function acceptInvite(token) {
    try {
        return await api.post(`/api/invites/${encodeURIComponent(token)}/accept`);
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/** What the team knows someone by: "Mia's Family" says more than "Kim Lee". */
export function memberName(member) {
    return member.familyLabel || member.displayName || member.email || 'Unnamed member';
}

const STAFF_ORDER = ['owner', 'coach', 'viewer'];

/** The member list as it is read: who runs the team, then the families by name. */
export function groupMembers(members) {
    const byName = (a, b) => memberName(a).localeCompare(memberName(b));
    return {
        staff: members.filter(m => m.role !== 'family')
            .sort((a, b) => STAFF_ORDER.indexOf(a.role) - STAFF_ORDER.indexOf(b.role) || byName(a, b)),
        families: members.filter(m => m.role === 'family').sort(byName)
    };
}

/**
 * Remove a member from a team
 */
export async function removeMember(teamId, memberId) {
    try {
        return await api.delete(`/api/teams/${teamId}/members/${memberId}`);
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Change a member's role
 */
export async function changeMemberRole(teamId, memberId, role) {
    try {
        return await api.put(`/api/teams/${teamId}/members/${memberId}/role`, { role });
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Leave a team.
 *
 * Goes to /membership rather than looking up your own member id and passing it
 * to the owner-only removal route, which is what this used to do — so it was
 * unusable by the people who need it, and never wired to anything.
 *
 * The server refuses if you are the team's only owner, since nothing could then
 * administer or delete the team.
 */
export async function leaveTeam(teamId) {
    try {
        return await api.delete(`/api/teams/${teamId}/membership`);
    } catch (error) {
        return { success: false, error: error.message };
    }
}

/**
 * Check if current user is owner of a team
 */
export async function isTeamOwner(teamId) {
    try {
        const result = await getTeamMembers(teamId);
        if (!result.success) return false;

        const user = await getUser();
        if (!user) return false;

        const self = result.data.find(m => m.userId === user.id);
        return self?.role === 'owner';
    } catch (error) {
        return false;
    }
}

/**
 * Get the user's role for a team
 */
export async function getTeamRole(teamId) {
    try {
        const result = await getTeamMembers(teamId);
        if (!result.success) return null;

        const user = await getUser();
        if (!user) return null;

        const self = result.data.find(m => m.userId === user.id);
        return self?.role || null;
    } catch (error) {
        return null;
    }
}

/**
 * Check for invite token in URL and return it
 */
export function getInviteTokenFromUrl() {
    const params = new URLSearchParams(window.location.search);
    return params.get('invite');
}

/**
 * Clear invite token from URL
 */
export function clearInviteTokenFromUrl() {
    const url = new URL(window.location.href);
    url.searchParams.delete('invite');
    window.history.replaceState({}, '', url.toString());
}

// Re-export team CRUD functions for convenience
export { getTeams, createTeam, updateTeam, deleteTeam };
