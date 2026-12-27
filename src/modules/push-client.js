/**
 * Notifications on this device.
 */

import { api } from './api-client.js';

export const PUSH_STATE = {
    ON: 'on',
    OFF: 'off',
    BLOCKED: 'blocked',
    /** An iPhone or iPad only allows them for an app on the Home Screen. */
    NEEDS_INSTALL: 'needs-install',
    UNSUPPORTED: 'unsupported'
};

const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
    // iPadOS calls itself a Mac
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const isInstalled = () => window.matchMedia?.('(display-mode: standalone)').matches
    || navigator.standalone === true;

const isSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function currentSubscription() {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration ? registration.pushManager.getSubscription() : null;
}

export async function getPushState() {
    if (!isSupported()) return isApple() && !isInstalled() ? PUSH_STATE.NEEDS_INSTALL : PUSH_STATE.UNSUPPORTED;
    if (Notification.permission === 'denied') return PUSH_STATE.BLOCKED;
    if (Notification.permission !== 'granted') return PUSH_STATE.OFF;
    return await currentSubscription() ? PUSH_STATE.ON : PUSH_STATE.OFF;
}

function keyBytes(base64url) {
    const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(base64), c => c.charCodeAt(0));
}

const register = subscription => api.post('/api/push/subscriptions', subscription.toJSON());

/** Must be called from a tap: browsers ignore the request otherwise. */
export async function enablePush() {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
        return { success: false, error: 'Notifications were not allowed' };
    }
    try {
        const key = await api.get('/api/push/key');
        if (!key.success) return key;
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBytes(key.data)
        });
        return await register(subscription);
    } catch (error) {
        console.error('Could not turn on notifications:', error);
        return { success: false, error: 'This device could not turn on notifications' };
    }
}

/** Turns them off here. Also at sign-out, or the next person gets this account's. */
export async function disablePush() {
    if (!isSupported()) return;
    try {
        const subscription = await currentSubscription();
        if (!subscription) return;
        await api.post('/api/push/unsubscribe', { endpoint: subscription.endpoint });
        await subscription.unsubscribe();
    } catch (error) {
        console.error('Could not turn off notifications:', error);
    }
}

/** Tells the server again about a subscription it may have lost or never had. */
export async function refreshPush() {
    try {
        if (await getPushState() === PUSH_STATE.ON) await register(await currentSubscription());
    } catch {
        // Offline. The next visit says it again.
    }
}
