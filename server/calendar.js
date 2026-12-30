/**
 * A team's schedule as a calendar a phone subscribes to.
 *
 * Unlike the .ics the app downloads, this is asked for again and again, so an
 * event keeps one UID for life: that is what makes a moved game move rather
 * than turn up twice.
 */

import { toDateOnly } from './date.js';
import { eventStart, parseClock, zonedInstant } from './event-time.js';

/** The same lengths the downloaded calendar uses. */
const GAME_MINUTES = { '12U': 75, '14U': 90, '16U': 90 };
const DEFAULT_MINUTES = 60;
const MINUTE = 60 * 1000;

/** RFC 5545 TEXT. A bare line break would end the property and break the file. */
function escapeText(text) {
    return String(text)
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ')
        .replace(/[\\;,]/g, '\\$&')
        .replace(/\n/g, '\\n');
}

/** Lines may be 75 bytes long; the rest goes on lines that start with a space. */
export function foldLine(line) {
    const lines = [];
    let current = '';
    let bytes = 0;
    // By code point, so no character is cut in half
    for (const char of line) {
        const size = Buffer.byteLength(char);
        if (bytes + size > 75) {
            lines.push(current);
            current = ' ';
            bytes = 1;
        }
        current += char;
        bytes += size;
    }
    return [...lines, current].join('\r\n');
}

const utcStamp = date => `${date.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
const dateStamp = date => date.toISOString().slice(0, 10).replace(/-/g, '');

/** When it is, as DTSTART and DTEND. */
function eventSpan(row, team) {
    const date = toDateOnly(row.game_date);
    // With no time zone the clock is read as UTC and written without the Z,
    // which a calendar takes as that time wherever it is
    const zone = team.timezone || 'UTC';
    const { startsAt, timed } = eventStart(row, zone);
    if (!timed) {
        const day = new Date(`${date}T00:00:00Z`);
        return [
            `DTSTART;VALUE=DATE:${dateStamp(day)}`,
            `DTEND;VALUE=DATE:${dateStamp(new Date(day.getTime() + 24 * 60 * MINUTE))}`
        ];
    }

    const endClock = parseClock(row.end_time);
    const stated = endClock && zonedInstant(date, endClock, zone);
    const minutes = (row.event_type !== 'practice' && GAME_MINUTES[team.age_division]) || DEFAULT_MINUTES;
    const endsAt = stated > startsAt ? stated : new Date(startsAt.getTime() + minutes * MINUTE);
    const stamp = instant => (team.timezone ? utcStamp(instant) : utcStamp(instant).slice(0, -1));
    return [`DTSTART:${stamp(startsAt)}`, `DTEND:${stamp(endsAt)}`];
}

function eventLines(row, team, userId) {
    const isPractice = row.event_type === 'practice';
    const what = isPractice
        ? `${team.name} Practice`
        : `${team.name} vs ${row.opponent} (${row.home_away === 'away' ? 'Away' : 'Home'})`;
    // Said in the title and not with STATUS:CANCELLED, which makes some
    // calendars drop the event: a game that vanishes looks like a fault
    const canceled = row.status === 'canceled';

    // This is copied to whoever runs the calendar, so nobody else is named in it
    const mine = isPractice || canceled ? [] : [
        row.snack_user_id === userId && 'the snack',
        row.fruit_user_id === userId && 'the halftime fruit'
    ].filter(Boolean);
    const description = [
        mine.length > 0 && `You're bringing ${mine.join(' and ')}.`,
        !parseClock(row.game_time) && 'Time to be announced.',
        row.jersey_color && `Jersey: ${row.jersey_color}`,
        row.notes
    ].filter(Boolean).join('\n');

    const changed = utcStamp(new Date(row.updated_at));
    return [
        'BEGIN:VEVENT',
        `UID:${row.id}@shinguard.app`,
        // When it last changed, not now: the same schedule is then the same
        // file, and an app that asks again is told nothing is new
        `DTSTAMP:${changed}`,
        `LAST-MODIFIED:${changed}`,
        ...eventSpan(row, team),
        `SUMMARY:${escapeText(canceled ? `CANCELED: ${what}` : what)}`,
        row.location && `LOCATION:${escapeText(row.location)}`,
        description && `DESCRIPTION:${escapeText(description)}`,
        canceled && 'TRANSP:TRANSPARENT',
        'END:VEVENT'
    ].filter(Boolean);
}

/**
 * @param {object} team - name, timezone and age_division, as the teams row has them
 * @param {object[]} fixtures - fixtures rows
 * @param {string} userId - whose calendar it is
 */
export function buildCalendar(team, fixtures, userId) {
    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Shinguard//Team Calendar//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        `X-WR-CALNAME:${escapeText(team.name)}`,
        // Both ask to be checked hourly. The app decides
        'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
        'X-PUBLISHED-TTL:PT1H',
        ...fixtures.flatMap(row => eventLines(row, team, userId)),
        'END:VCALENDAR'
    ].map(foldLine).join('\r\n') + '\r\n';
}
