import { describe, test, expect } from '@jest/globals';
import {
    adoptSignups, changedFields, continuesRun, eventTimes, hubTarget, mergeLatest, upcomingEvents, weeklyDates
} from '../src/modules/hub.js';
import { generateIcsEvent } from '../src/modules/schedule.js';

const ids = (...list) => list.map(id => ({ id }));

describe('team hub logic', () => {
    test('new messages join the older ones already scrolled back to', () => {
        expect(mergeLatest(ids(1, 2, 3, 4), ids(3, 4, 5), true)).toEqual({ messages: ids(1, 2, 3, 4, 5), reset: false });
    });

    test('a gap after a long sleep starts again rather than being hidden', () => {
        expect(mergeLatest(ids(1, 2), ids(8, 9), true)).toEqual({ messages: ids(8, 9), reset: true });
    });

    test('an emptied chat empties', () => {
        expect(mergeLatest(ids(1), [], false).messages).toEqual([]);
    });

    test('a run of messages shares one name until somebody else, a pause, or an announcement', () => {
        const at = (minute, id = 'a', more = {}) =>
            ({ author: { id }, createdAt: new Date(2026, 8, 1, 12, minute).toISOString(), ...more });
        expect(continuesRun(at(0), at(1))).toBe(true);
        expect(continuesRun(undefined, at(1))).toBe(false);
        expect(continuesRun(at(0), at(1, 'b'))).toBe(false);
        expect(continuesRun(at(0), at(6))).toBe(false);
        expect(continuesRun(at(0), at(1, 'a', { announcement: true }))).toBe(false);
        expect(continuesRun(at(0, null), at(1, null))).toBe(false);
    });

    test('weekly practices, across a clock change and a year end', () => {
        expect(weeklyDates('2026-10-27', '2026-11-10')).toEqual(['2026-10-27', '2026-11-03', '2026-11-10']);
        expect(weeklyDates('2026-12-29', '2027-01-06')).toEqual(['2026-12-29', '2027-01-05']);
        expect(weeklyDates('2026-10-27', '')).toEqual(['2026-10-27']);
        expect(weeklyDates('2026-01-01', '2099-01-01')).toHaveLength(52);
    });

    test('practices on several days of the week', () => {
        // Starts on a Monday, so the first is the Tuesday
        expect(weeklyDates('2026-10-26', '2026-11-05', [4, 2]))
            .toEqual(['2026-10-27', '2026-10-29', '2026-11-03', '2026-11-05']);
        expect(weeklyDates('2026-10-28', '', [2, 4])).toEqual(['2026-10-29', '2026-11-03']);
        expect(weeklyDates('2026-10-26', '2026-10-26', [2])).toEqual([]);
        expect(weeklyDates('2026-10-26', '', [])).toEqual([]);
        // The server refuses a batch of more than 200
        expect(weeklyDates('2026-01-01', '2099-01-01', [0, 1, 2, 3, 4, 5, 6])).toHaveLength(200);
    });

    test('what is coming up keeps today and the canceled, soonest first', () => {
        const events = [
            { id: 'later', gameDate: '2026-09-12', gameTime: '14:00' },
            { id: 'past', gameDate: '2026-09-01' },
            { id: 'off', gameDate: '2026-09-12', gameTime: '09:00', status: 'canceled' },
            { id: 'today', gameDate: '2026-09-02' },
            { id: 'done', gameDate: '2026-09-02', status: 'completed' }
        ];
        expect(upcomingEvents(events, '2026-09-02').map(e => e.id)).toEqual(['today', 'off', 'later']);
    });

    test('only what the coach changed is sent', () => {
        const before = { id: 1, location: 'A', snackParent: '', notes: null };
        expect(changedFields(before, { id: 1, location: 'B', snackParent: '', notes: '' })).toEqual({ location: 'B' });
    });

    test('sign-ups reach the schedule tab and touch nothing else', () => {
        const fixtures = [{ id: 1, snackParent: '', fruitParent: '', location: 'mine' }, { id: 2 }];
        const next = adoptSignups(fixtures, [{ id: 1, snackParent: 'Kim', fruitParent: '', location: 'theirs' }]);
        expect(next[0]).toEqual({ id: 1, snackParent: 'Kim', fruitParent: '', location: 'mine' });
        expect(next[1]).toBe(fixtures[1]);
        expect(adoptSignups(next, [{ id: 1, snackParent: 'Kim', fruitParent: '' }])).toBe(next);
    });

    test('a notification opens where it says, and nothing else does', () => {
        expect(hubTarget('/?hub=chat&team=t1')).toEqual({ view: 'chat', teamId: 't1' });
        expect(hubTarget('/?hub=admin')).toBeNull();
        expect(hubTarget('/')).toBeNull();
    });

    test('times read as a range', () => {
        expect(eventTimes({ gameTime: '17:00', endTime: '18:30' })).toBe('5:00 PM – 6:30 PM');
        expect(eventTimes({})).toBe('Time to be announced');
    });

    test('a practice in the calendar file is a practice, and ends when it ends', () => {
        const ics = generateIcsEvent({
            id: 1, eventType: 'practice', opponent: 'Practice', gameDate: '2026-09-01',
            gameTime: '17:00', endTime: '18:30', notes: 'Bring\nwater'
        }, 'Tigers');
        expect(ics).toContain('SUMMARY:Tigers Practice\r\n');
        expect(ics).toContain('DTEND:20260901T183000');
        expect(ics).toContain('Bring\\nwater');
        expect(ics).not.toContain('vs');
    });
});
