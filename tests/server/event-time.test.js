import { describe, test, expect } from '@jest/globals';
import { dateInZone, eventStart, formatClock, isTimezone, parseClock, zonedInstant } from '../../server/event-time.js';

describe('event times', () => {
    test.each([
        ['14:30', { hours: 14, minutes: 30 }],
        ['9:05', { hours: 9, minutes: 5 }],
        ['9:00 AM', { hours: 9, minutes: 0 }],
        ['12:15 am', { hours: 0, minutes: 15 }],
        ['12:15 PM', { hours: 12, minutes: 15 }],
        ['', null], [null, null], ['TBD', null], ['25:00', null], ['13:00 PM', null]
    ])('reads %p', (text, expected) => expect(parseClock(text)).toEqual(expected));

    test('shows a time the way a parent reads it', () => {
        expect(formatClock('14:30')).toBe('2:30 PM');
        expect(formatClock('00:05')).toBe('12:05 AM');
        expect(formatClock('TBD')).toBe('');
    });

    test('a 2pm Saturday game in Hawaii is midnight UTC', () => {
        expect(zonedInstant('2026-08-29', { hours: 14, minutes: 0 }, 'Pacific/Honolulu').toISOString())
            .toBe('2026-08-30T00:00:00.000Z');
    });

    test('follows the clocks across daylight saving', () => {
        const at9 = date => zonedInstant(date, { hours: 9, minutes: 0 }, 'America/Los_Angeles').toISOString();
        expect(at9('2026-10-31')).toBe('2026-10-31T16:00:00.000Z');
        expect(at9('2026-11-01')).toBe('2026-11-01T17:00:00.000Z');
        expect(at9('2026-03-08')).toBe('2026-03-08T16:00:00.000Z');
    });

    test('the date is the one on the team\'s calendar', () => {
        expect(dateInZone(new Date('2026-08-30T05:00:00Z'), 'Pacific/Honolulu')).toBe('2026-08-29');
    });

    test('an event with no time still has a start, marked as untimed', () => {
        const start = eventStart({ game_date: '2026-08-29', game_time: '' }, 'UTC');
        expect(start).toEqual({ startsAt: new Date('2026-08-29T09:00:00Z'), timed: false });
    });

    test('knows a time zone from a typo', () => {
        expect(isTimezone('Pacific/Honolulu')).toBe(true);
        expect(isTimezone('Mars/Base')).toBe(false);
        expect(isTimezone(undefined)).toBe(false);
    });
});
