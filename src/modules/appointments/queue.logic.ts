import type { Appointment } from '../../generated/prisma/client.js';

export type QueueRow = Pick<
  Appointment,
  | 'id'
  | 'serial'
  | 'status'
  | 'startsAt'
  | 'endsAt'
  | 'returnedAt'
  | 'calledAt'
  | 'completedAt'
>;

const MINUTE = 60_000;

/** Who is seen next: people who came back first, then by serial. */
export const waitingLine = <T extends QueueRow>(rows: T[]): T[] =>
  rows
    .filter(({ status }) => status === 'CHECKED_IN')
    .sort(
      (a, b) =>
        (a.returnedAt?.getTime() ?? Infinity) -
          (b.returnedAt?.getTime() ?? Infinity) || a.serial - b.serial,
    );

/** Average of the last 5 visits today; the slot length until there is one. */
export function averageMinutes(rows: QueueRow[]): number {
  const lengths = rows
    .filter(
      (row) => row.status === 'COMPLETED' && row.calledAt && row.completedAt,
    )
    .sort((a, b) => b.completedAt!.getTime() - a.completedAt!.getTime())
    .slice(0, 5)
    .map(
      (row) => (row.completedAt!.getTime() - row.calledAt!.getTime()) / MINUTE,
    );
  if (lengths.length) {
    return lengths.reduce((sum, length) => sum + length, 0) / lengths.length;
  }
  const [first] = rows;
  return first
    ? (first.endsAt.getTime() - first.startsAt.getTime()) / MINUTE
    : 0;
}

/** What one patient sees while waiting. */
export function placeInQueue(rows: QueueRow[], id: string, now: Date) {
  const me = rows.find((row) => row.id === id)!;
  const current = rows.find(({ status }) => status === 'IN_CONSULTATION');
  const line = waitingLine(rows);
  const ahead =
    me.status === 'CHECKED_IN'
      ? line.findIndex((row) => row.id === id)
      : me.status === 'BOOKED'
        ? rows.filter(
            (row) =>
              row.serial < me.serial &&
              (row.status === 'BOOKED' || row.status === 'CHECKED_IN'),
          ).length
        : null;

  let waitMinutes: number | null = null;
  if (ahead !== null) {
    const average = averageMinutes(rows);
    const elapsed = current?.calledAt
      ? (now.getTime() - current.calledAt.getTime()) / MINUTE
      : average;
    waitMinutes = ahead * average + Math.max(0, average - elapsed);
    if (me.status === 'BOOKED') {
      const untilSlot = (me.startsAt.getTime() - now.getTime()) / MINUTE;
      waitMinutes = Math.max(waitMinutes, untilSlot);
    }
    waitMinutes = Math.round(waitMinutes);
  }
  return { nowSeeing: current?.serial ?? null, ahead, waitMinutes };
}
