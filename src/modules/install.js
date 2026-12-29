/**
 * Installing Shinguard as an app on this device.
 *
 * Chrome, Edge and Samsung Internet hand the page an event it can use to ask.
 * Safari has nothing of the kind: the person has to do it from the Share menu,
 * so all the app can do there is say how.
 */

import { safeGetFromStorage, safeSetToStorage } from './storage.js';

export const INSTALL_STATE = {
    INSTALLED: 'installed',
    /** The browser will ask when told to. */
    READY: 'ready',
    /** iPhone or iPad: by hand, from the Share menu. */
    APPLE: 'apple',
    /** Not offered: already installed, or a browser that keeps it in a menu. */
    UNAVAILABLE: 'unavailable'
};

/** The installed app starts signed out, even when Safari is signed in. */
export const appleSteps = (isGuest) => 'Tap Share (it may be under the ••• button), then Add to Home Screen. '
    + (isGuest ? 'Open Shinguard from there and enter your code.' : 'Open Shinguard from there and sign in.');

const DISMISSED_KEY = 'shinguard_install_dismissed';

export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
    // iPadOS calls itself a Mac
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const isInstalled = () => Boolean(window.matchMedia?.('(display-mode: standalone)').matches)
    || navigator.standalone === true;

let promptEvent = null;
let justInstalled = false;
const listeners = new Set();
const changed = () => listeners.forEach(listener => listener());

/** Called before React starts: the browser fires its event once, and early. */
export function watchInstall() {
    window.addEventListener('beforeinstallprompt', (event) => {
        // Our own offer stands in for the browser's bar
        event.preventDefault();
        promptEvent = event;
        justInstalled = false;
        changed();
    });
    window.addEventListener('appinstalled', () => {
        promptEvent = null;
        justInstalled = true;
        changed();
    });
}

export function subscribeInstall(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function getInstallState() {
    if (justInstalled || isInstalled()) return INSTALL_STATE.INSTALLED;
    if (promptEvent) return INSTALL_STATE.READY;
    return isApple() ? INSTALL_STATE.APPLE : INSTALL_STATE.UNAVAILABLE;
}

/** Whether to bring it up unasked: on a phone or tablet, until told no. */
export function shouldNudgeInstall() {
    const state = getInstallState();
    return (state === INSTALL_STATE.APPLE
            || (state === INSTALL_STATE.READY && window.matchMedia('(pointer: coarse)').matches))
        && !safeGetFromStorage(DISMISSED_KEY);
}

export function dismissInstall() {
    safeSetToStorage(DISMISSED_KEY, '1');
    changed();
}

/** Must be called from a tap. The browser allows each event to ask only once. */
export async function promptInstall() {
    const event = promptEvent;
    if (!event) return;
    promptEvent = null;
    try {
        await event.prompt();
        const { outcome } = await event.userChoice;
        if (outcome === 'dismissed') dismissInstall();
    } catch (error) {
        console.error('Could not offer to install:', error);
    }
    changed();
}
