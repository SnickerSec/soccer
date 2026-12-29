/**
 * Joining a team by name, without a Google account.
 */

import { api } from './api-client.js';

const NO_SIGNAL = { success: false, error: 'No connection. Try again when you have a signal.' };

const attempt = (request) => request.catch(() => NO_SIGNAL);

/**
 * Loads the app again as the person just signed in: the session is a new one,
 * and startup is what already knows how to open a family's team.
 */
async function enter(request) {
    const res = await attempt(request);
    if (res.success) window.location.replace('/');
    return res;
}

export const joinByName = (token, name) => enter(api.post(`/api/invites/${encodeURIComponent(token)}/join`, { name }));
export const redeemGuestCode = (code) => enter(api.post('/api/guest/redeem', { code }));
export const getGuestCode = () => attempt(api.post('/api/guest/code'));
