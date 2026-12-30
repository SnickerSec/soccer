/**
 * The calendar feed, as a calendar app reads it.
 */

import { describe, test, expect } from '@jest/globals';
import { buildCalendar, foldLine } from '../server/calendar.js';

const team = { name: 'Tigers', timezone: 'America/New_York', age_division: '12U' };
const row = (fields = {}) => ({
    id: 'f1', event_type: 'game', game_date: '2026-10-31', game_time: '14:00', end_time: '', opponent: 'Strikers',
    location: 'Field 2', home_away: 'home', status: 'upcoming', jersey_color: '', notes: '',
    snack_user_id: null, fruit_user_id: null, updated_at: new Date('2026-09-01T12:00:00Z'), ...fields
});
/** Unfolded, as the reader sees it. */
const build = (fields, forTeam = team, user = 'me') =>
    buildCalendar(forTeam, [row(fields)], user).replace(/\r\n /g, '').split('\r\n');

describe('calendar feed', () => {
    test('a time is a moment in the team\'s zone, on both sides of a clock change', () => {
        expect(build()).toEqual(expect.arrayContaining(['DTSTART:20261031T180000Z', 'DTEND:20261031T191500Z']));
        expect(build({ game_date: '2026-11-01' })).toContain('DTSTART:20261101T190000Z');
        expect(build({ event_type: 'practice', end_time: '15:30' })).toContain('DTEND:20261031T193000Z');
        // An end before the start is a slip, not a negative length
        expect(build({ end_time: '13:00' })).toContain('DTEND:20261031T191500Z');
    });

    test('with no zone yet, it is the time on the clock', () => {
        expect(build({}, { ...team, timezone: null })).toContain('DTSTART:20261031T140000');
    });

    test('no time yet is the whole day, over the end of a month', () => {
        const lines = build({ game_time: '' });
        expect(lines).toEqual(expect.arrayContaining([
            'DTSTART;VALUE=DATE:20261031', 'DTEND;VALUE=DATE:20261101', 'DESCRIPTION:Time to be announced.'
        ]));
    });

    test('a canceled game stays and says so', () => {
        const lines = build({ status: 'canceled', snack_user_id: 'me' });
        expect(lines).toContain('SUMMARY:CANCELED: Tigers vs Strikers (Home)');
        expect(lines.join('\n')).not.toMatch(/STATUS|bringing/);
    });

    test('says what you are bringing and never what somebody else is', () => {
        const fields = { snack_user_id: 'me', snack_parent: 'Kim', fruit_user_id: 'dad', fruit_parent: 'Leo' };
        expect(build(fields)).toContain("DESCRIPTION:You're bringing the snack.");
        expect(build(fields, team, 'other').join('\n')).not.toMatch(/bringing|Kim|Leo/);
    });

    test('text cannot break out of its line', () => {
        const lines = build({ location: 'Park; Field 2, Main St\\', notes: 'Bring water\r\nEND:VEVENT\u0000' });
        expect(lines).toContain('LOCATION:Park\\; Field 2\\, Main St\\\\');
        expect(lines).toContain('DESCRIPTION:Bring water\\nEND:VEVENT ');
        expect(lines.filter(line => line === 'END:VEVENT')).toHaveLength(1);
    });

    test('long lines fold at 75 bytes without cutting a character', () => {
        const line = `SUMMARY:${'⚽é'.repeat(60)}`;
        const folded = foldLine(line).split('\r\n');
        expect(folded.length).toBeGreaterThan(1);
        for (const part of folded) expect(Buffer.byteLength(part)).toBeLessThanOrEqual(75);
        expect(folded.map((part, i) => (i ? part.slice(1) : part)).join('')).toBe(line);
    });
});
