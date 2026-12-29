import { localDate, zonedTime } from '../../common/time.js';
import { daySlots, type WorkingHours } from './slots.js';

const hours = (
  startMinute: number,
  endMinute: number,
  branchId = 'a',
): WorkingHours => ({
  weekday: 2, // 2026-12-29 is a Tuesday
  startMinute,
  endMinute,
  slotMinutes: 15,
  branchId,
  branch: { timezone: 'Asia/Dhaka' },
});

describe('time zones', () => {
  it('knows the local date and time', () => {
    const lateEvening = new Date('2026-12-28T19:00:00Z');
    expect(localDate(lateEvening, 'Asia/Dhaka')).toBe('2026-12-29');
    expect(zonedTime('2026-12-29', 9 * 60, 'Asia/Dhaka').toISOString()).toBe(
      '2026-12-29T03:00:00.000Z',
    );
  });

  it('follows a clock change', () => {
    const at = (date: string) =>
      zonedTime(date, 9 * 60, 'Europe/London').toISOString();
    expect(at('2026-03-28')).toBe('2026-03-28T09:00:00.000Z');
    expect(at('2026-03-29')).toBe('2026-03-29T08:00:00.000Z');
  });
});

describe('daySlots', () => {
  it('numbers the slots through the whole day, over two branches', () => {
    const slots = daySlots(
      [hours(840, 870, 'b'), hours(540, 580)],
      '2026-12-29',
    );
    expect(slots.map(({ serial, branchId }) => `${serial}${branchId}`)).toEqual(
      [
        '1a',
        '2a', // the last 10 minutes are too short for a slot
        '3b',
        '4b',
      ],
    );
  });

  it('has no slots on a day off', () => {
    expect(daySlots([hours(540, 600)], '2026-12-30')).toEqual([]);
  });
});
