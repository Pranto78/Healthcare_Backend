import { placeInQueue, type QueueRow, waitingLine } from './queue.logic.js';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 29, 3, minutes));
const row = (
  serial: number,
  status: QueueRow['status'],
  extra: Partial<QueueRow> = {},
): QueueRow => ({
  id: `s${serial}`,
  serial,
  status,
  startsAt: at((serial - 1) * 15),
  endsAt: at(serial * 15),
  returnedAt: null,
  calledAt: null,
  completedAt: null,
  ...extra,
});

describe('queue', () => {
  it('calls a person who came back first, then by serial', () => {
    const rows = [
      row(5, 'CHECKED_IN'),
      row(2, 'CHECKED_IN', { returnedAt: at(50) }),
      row(4, 'CHECKED_IN'),
      row(3, 'BOOKED'),
    ];
    expect(waitingLine(rows).map(({ serial }) => serial)).toEqual([2, 4, 5]);
  });

  it('estimates from the length of finished visits', () => {
    const rows = [
      row(1, 'COMPLETED', { calledAt: at(0), completedAt: at(10) }),
      row(2, 'IN_CONSULTATION', { calledAt: at(10) }),
      row(3, 'CHECKED_IN'),
      row(4, 'CHECKED_IN'),
    ];
    // 4 minutes into serial 2: 6 left there, then 10 for serial 3.
    expect(placeInQueue(rows, 's4', at(14))).toEqual({
      nowSeeing: 2,
      ahead: 1,
      waitMinutes: 16,
    });
  });

  it('never promises a booked patient an earlier time than the slot', () => {
    const rows = [row(1, 'BOOKED'), row(9, 'BOOKED')];
    expect(placeInQueue(rows, 's9', at(0))).toMatchObject({
      ahead: 1,
      waitMinutes: 120,
    });
  });
});
