import { weekdayOf, zonedTime } from '../../common/time.js';

export interface WorkingHours {
  weekday: number;
  startMinute: number;
  endMinute: number;
  slotMinutes: number;
  branchId: string;
  branch: { timezone: string };
}

export interface Slot {
  startsAt: Date;
  endsAt: Date;
  branchId: string;
  serial: number;
}

/** All slots of a doctor's day. The serial is the position in that day. */
export function daySlots(schedules: WorkingHours[], date: string): Slot[] {
  const weekday = weekdayOf(date);
  return schedules
    .filter((hours) => hours.weekday === weekday)
    .sort((a, b) => a.startMinute - b.startMinute)
    .flatMap(({ startMinute, endMinute, slotMinutes, branchId, branch }) =>
      Array.from(
        { length: Math.floor((endMinute - startMinute) / slotMinutes) },
        (_, index) => {
          const start = startMinute + index * slotMinutes;
          return {
            startsAt: zonedTime(date, start, branch.timezone),
            endsAt: zonedTime(date, start + slotMinutes, branch.timezone),
            branchId,
          };
        },
      ),
    )
    .map((slot, index) => ({ ...slot, serial: index + 1 }));
}

export const overlaps = (
  a: { startsAt: Date; endsAt: Date },
  b: { startsAt: Date; endsAt: Date },
) => a.startsAt < b.endsAt && b.startsAt < a.endsAt;
