// A gym's busy times for the gym analytics screen suite: twelve covered days a
// weekday except Wednesday, and 36 recorded climbers at midnight on Monday.
import type { GymBusyTimes } from '@boardsesh/shared-schema';

const busyWeekdays = Array.from({ length: 7 }, (_, index) => ({
  dayOfWeek: index + 1,
  eligibleDates: index === 2 ? 0 : 12,
  recordedClimbers: index === 0 ? 36 : 0,
}));
export const busyTimes: GymBusyTimes = {
  status: 'ready',
  startDate: '2026-08-09',
  endDate: '2026-11-06',
  firstCoveredDate: '2026-08-10',
  coveredDates: 72,
  instantDisplays: 4,
  instantTicks: 3,
  dateOnlyRecords: 0,
  unplacedDateOnlyRecords: 0,
  unknownTimeRecords: 0,
  hasUnboundedUnknownTime: false,
  weekdays: busyWeekdays,
  hours: busyWeekdays.flatMap((entry) =>
    Array.from({ length: 24 }, (_, hour) => ({
      ...entry,
      hour,
      recordedClimbers: entry.dayOfWeek === 1 && hour === 0 ? 36 : 0,
    })),
  ),
};
