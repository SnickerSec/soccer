/**
 * When an event happens, as a moment.
 *
 * A fixture holds a calendar date and a wall-clock time, which is what a coach
 * means and what every screen shows. A reminder needs the instant, and the
 * server is not where the team is, so the team's own zone supplies the rest.
 */

import { toDateOnly } from './date.js';

export function isTimezone(zone) {
    if (typeof zone !== 'string' || !zone || zone.length > 64) return false;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: zone });
        return true;
    } catch {
        return false;
    }
}

/** '14:30', '9:00', '9:00 AM' → { hours, minutes }, or null if it is no time. */
export function parseClock(text) {
    const match = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?m?\.?\s*$/i.exec(text || '');
    if (!match) return null;
    let hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (match[3]) {
        if (hours < 1 || hours > 12) return null;
        hours = (hours % 12) + (match[3].toLowerCase() === 'p' ? 12 : 0);
    }
    return hours > 23 || minutes > 59 ? null : { hours, minutes };
}

export function formatClock(text) {
    const clock = parseClock(text);
    if (!clock) return '';
    const minutes = String(clock.minutes).padStart(2, '0');
    return `${clock.hours % 12 || 12}:${minutes} ${clock.hours < 12 ? 'AM' : 'PM'}`;
}

/** What the wall clock in `zone` reads at `instant`, as if it were UTC. */
function wallClock(instant, zone) {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone: zone, hourCycle: 'h23',
            year: 'numeric', month: 'numeric', day: 'numeric',
            hour: 'numeric', minute: 'numeric', second: 'numeric'
        }).formatToParts(instant).map(p => [p.type, Number(p.value)])
    );
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** The instant at which `zone` reads this date and time. */
export function zonedInstant(date, { hours, minutes }, zone) {
    const [y, m, d] = date.split('-').map(Number);
    const wanted = Date.UTC(y, m - 1, d, hours, minutes);
    // Twice, because the offset at the first guess may be from the other side
    // of a clock change
    let guess = wanted;
    for (let i = 0; i < 2; i++) guess += wanted - wallClock(new Date(guess), zone);
    return new Date(guess);
}

/** The calendar date in `zone` at `instant`, 'YYYY-MM-DD'. */
export function dateInZone(instant, zone) {
    return new Date(wallClock(instant, zone)).toISOString().slice(0, 10);
}

/**
 * When a fixtures row starts. An event with no readable time is taken as 9am,
 * so its day-before reminder still has a moment to go out; `timed` says which.
 */
export function eventStart(row, zone) {
    const clock = parseClock(row.game_time);
    return {
        startsAt: zonedInstant(toDateOnly(row.game_date), clock || { hours: 9, minutes: 0 }, zone),
        timed: Boolean(clock)
    };
}
