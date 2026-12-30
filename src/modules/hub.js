/**
 * The team hub: chat, sign-ups and practices, as calls and as plain logic.
 */

import { api } from './api-client.js';
import { formatTimeString, toDateOnly } from './schedule.js';

/** Every call answers { success }, so a dead signal is handled like a refusal. */
async function call(method, url, body) {
    try {
        return await api[method](url, body);
    } catch (error) {
        return { success: false, error: 'No connection' };
    }
}

const team = teamId => `/api/teams/${encodeURIComponent(teamId)}`;

export const hubApi = {
    info: teamId => call('get', `${team(teamId)}/hub`),
    saveMine: (teamId, prefs) => call('put', `${team(teamId)}/hub/me`, prefs),
    saveReminders: (teamId, settings) => call('put', `${team(teamId)}/hub/reminders`, settings),
    familyLink: (teamId, reset = false) => call('post', `${team(teamId)}/family-link`, { reset }),
    calendarLink: (teamId, reset = false) => call('post', `${team(teamId)}/calendar`, { reset }),
    events: teamId => call('get', `${team(teamId)}/fixtures`),
    signUp: (eventId, duty) => call('post', `/api/fixtures/${eventId}/signups/${duty}`),
    backOut: (eventId, duty) => call('delete', `/api/fixtures/${eventId}/signups/${duty}`),
    replies: teamId => call('get', `${team(teamId)}/replies`),
    // The date and time go along: the answer is to those
    reply: ({ id, gameDate, gameTime }, going) =>
        call('put', `/api/fixtures/${id}/reply`, { going, gameDate, gameTime: gameTime || '' }),
    messages: (teamId, before) =>
        call('get', `${team(teamId)}/messages${before ? `?before=${before}` : ''}`),
    send: (teamId, message) => call('post', `${team(teamId)}/messages`, message),
    markRead: (teamId, lastId) => call('put', `${team(teamId)}/messages/read`, { lastId }),
    remove: (teamId, id) => call('delete', `${team(teamId)}/messages/${id}`),
    clearRemoved: (teamId, id) => call('delete', `${team(teamId)}/messages/${id}/line`)
};

/** The address that opens a calendar app and offers to subscribe. */
export const webcalUrl = url => url.replace(/^https?:/, 'webcal:');

/** Google Calendar's page for adding one, which works on a computer only. */
export const googleCalendarUrl = url =>
    `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl(url))}`;

export const isPractice = event => event?.eventType === 'practice';

export const eventTitle = event => (isPractice(event) ? 'Practice' : `vs ${event.opponent}`);

/** '5:00 PM – 6:30 PM', '5:00 PM', or that the time is not settled. */
export function eventTimes(event) {
    if (!event.gameTime) return 'Time to be announced';
    return [event.gameTime, event.endTime].filter(Boolean).map(formatTimeString).join(' – ');
}

const byStart = (a, b) =>
    (a.gameDate || '').localeCompare(b.gameDate || '') || (a.gameTime || '').localeCompare(b.gameTime || '');

/** What is still to come, soonest first. Canceled ones stay, to be seen as canceled. */
export function upcomingEvents(events, today = toDateOnly()) {
    return (events || [])
        .filter(e => e.status !== 'completed' && (e.gameDate || '') >= today)
        .sort(byStart);
}

/**
 * The newest page of chat laid over what is on screen.
 *
 * Pages loaded by scrolling back are kept as long as the two meet. If more was
 * said while the phone slept than fits in a page they do not, and keeping the
 * old ones would hide the gap: the list starts again from the newest page.
 */
export function mergeLatest(current, latest, latestHasMore) {
    if (latest.length === 0) return { messages: [], reset: true };
    const oldest = latest[0].id;
    const older = current.filter(m => m.id < oldest);
    const meets = !latestHasMore || current.some(m => m.id >= oldest);
    return meets && older.length > 0
        ? { messages: [...older, ...latest], reset: false }
        : { messages: latest, reset: true };
}

/** How long a run of messages from one person stays one run. */
const RUN_MS = 5 * 60 * 1000;

/** Whether `message` carries straight on from `previous`, needing no name of its own. */
export function continuesRun(previous, message) {
    return Boolean(previous)
        && previous.author.id !== null
        && previous.author.id === message.author.id
        && !previous.announcement && !message.announcement
        && toDateOnly(new Date(previous.createdAt)) === toDateOnly(new Date(message.createdAt))
        && new Date(message.createdAt) - new Date(previous.createdAt) < RUN_MS;
}

/** A year of weeks; a season is a third of that. */
const MAX_SERIES_DAYS = 52 * 7;
/** As many as the server takes in one batch. */
const MAX_SERIES = 200;

/** 0 for Sunday, as Date has it. */
export function weekday(date) {
    const [y, m, d] = date.split('-').map(Number);
    return new Date(y, m - 1, d).getDay();
}

/**
 * Every one of `days` (weekdays, 0 for Sunday) from `first` to `until`, both
 * included. With no `until`, one week's worth.
 */
export function weeklyDates(first, until, days = [weekday(first)]) {
    const [y, m, d] = first.split('-').map(Number);
    const dates = [];
    const span = until ? MAX_SERIES_DAYS : 7;
    for (let offset = 0; offset < span && dates.length < MAX_SERIES; offset++) {
        const day = new Date(y, m - 1, d + offset);
        const date = toDateOnly(day);
        if (until && date > until) break;
        if (days.includes(day.getDay())) dates.push(date);
    }
    return dates;
}

/** Who is bringing what, copied from the server's events onto this device's. */
export function adoptSignups(fixtures, events) {
    const byId = new Map(events.map(e => [e.id, e]));
    let changed = false;
    const next = fixtures.map(f => {
        const e = byId.get(f.id);
        if (!e || (e.snackParent === f.snackParent && e.fruitParent === f.fruitParent)) return f;
        changed = true;
        return { ...f, snackParent: e.snackParent, fruitParent: e.fruitParent };
    });
    return changed ? next : fixtures;
}

/**
 * The fields of a match the coach actually changed.
 *
 * Sending the whole form would put back every field as it was when the form
 * opened, which wipes a snack sign-up made while the coach was typing.
 */
export function changedFields(before, after) {
    return Object.fromEntries(
        Object.entries(after).filter(([key, value]) => key !== 'id' && (before?.[key] ?? '') !== (value ?? ''))
    );
}

/** Reads and clears a notification's destination from an address. */
export function hubTarget(href) {
    const params = new URL(href, 'http://localhost').searchParams;
    const view = params.get('hub');
    return ['events', 'chat', 'settings'].includes(view)
        ? { view, teamId: params.get('team') }
        : null;
}
