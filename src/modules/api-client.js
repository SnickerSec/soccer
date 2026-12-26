/**
 * API Client Module
 * Thin fetch() wrapper replacing the Supabase client
 */

// undefined means "not looked up yet"; null means "looked up, signed out".
// Caching the signed-out answer matters: without it every isAuthenticated()
// call re-hit /api/auth/me and burned through the API rate limit.
let cachedUser;
let pendingUserRequest = null;
let csrfToken = null;

const STATE_CHANGING_METHODS = ['POST', 'PUT', 'DELETE', 'PATCH'];

/**
 * Fetch a CSRF token from the server and cache it
 */
async function ensureCsrfToken() {
    if (csrfToken) return;
    try {
        const res = await fetch('/api/csrf-token', { credentials: 'include' });
        const data = await res.json();
        csrfToken = data.token;
    } catch (e) {
        // Server may not be available
    }
}

/** The body server.js answers a missing or stale CSRF token with. */
const CSRF_REJECTION = 'Invalid or missing CSRF token';

/**
 * Make an authenticated API request.
 *
 * A CSRF rejection is a 403, and so is a viewer's write, but only the second
 * is about the write: the first means the token request died on a bad signal,
 * or the session has moved on since. The sync queue drops what is refused with
 * a 403, so a token failure must not look like one — that threw away a game
 * saved at the field. It is retried once with a new token, and if that fails
 * too it is reported as status 0, which the queue keeps.
 */
async function request(method, url, body = null) {
    const result = await send(method, url, body);
    if (!isCsrfRejection(result)) return result;

    csrfToken = null;
    const retried = await send(method, url, body);
    return isCsrfRejection(retried) ? { ...retried, success: false, status: 0 } : retried;
}

function isCsrfRejection(result) {
    return result?.status === 403 && result.error === CSRF_REJECTION;
}

async function send(method, url, body) {
    if (STATE_CHANGING_METHODS.includes(method)) {
        await ensureCsrfToken();
    }

    const options = {
        method,
        credentials: 'include',
        headers: {}
    };

    if (STATE_CHANGING_METHODS.includes(method) && csrfToken) {
        options.headers['x-csrf-token'] = csrfToken;
    }

    if (body !== null) {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(body);
    }

    const response = await fetch(url, options);

    // Rate-limit and proxy errors come back as plain text, so response.json()
    // would throw a parse error that says nothing about what happened.
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
        const text = await response.text();
        return {
            success: false,
            status: response.status,
            error: text || `Request failed with status ${response.status}`
        };
    }

    const data = await response.json();

    // The HTTP status, kept for the callers that have to tell one failure from
    // another: the sync queue drops a delete the server answers 404 to, since
    // the row it was going to remove is already gone, but must keep one that
    // failed with a 500.
    if (!response.ok && data && typeof data === 'object' && data.status === undefined) {
        data.status = response.status;
    }

    return data;
}

export const api = {
    get: (url) => request('GET', url),
    post: (url, body) => request('POST', url, body),
    put: (url, body) => request('PUT', url, body),
    delete: (url) => request('DELETE', url)
};

/**
 * Get current session (check auth status)
 */
export async function getSession() {
    const user = await getUser();
    return user ? { user } : null;
}

/**
 * Get current user from server
 */
export async function getUser() {
    if (cachedUser !== undefined) {
        return cachedUser;
    }

    // Callers on startup overlap; share one request rather than firing several.
    if (pendingUserRequest) return pendingUserRequest;

    pendingUserRequest = (async () => {
        try {
            const result = await api.get('/api/auth/me');
            if (result.success && result.data) {
                cachedUser = result.data;
                await ensureCsrfToken();
                return cachedUser;
            }
            cachedUser = null;
        } catch (e) {
            // Offline or server error. Leave the lookup uncached so a later
            // call can retry once the connection is back.
        }
        return cachedUser ?? null;
    })();

    try {
        return await pendingUserRequest;
    } finally {
        pendingUserRequest = null;
    }
}

/**
 * Check if user is authenticated
 */
export async function isAuthenticated() {
    const user = await getUser();
    return !!user;
}

/**
 * Clear cached user (called on sign-out)
 */
export function clearUserCache() {
    // undefined, not null: the next call should ask the server again rather
    // than assume the user is signed out.
    cachedUser = undefined;
    pendingUserRequest = null;
}
