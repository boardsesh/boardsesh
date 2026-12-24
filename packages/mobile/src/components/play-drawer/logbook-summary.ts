import type { TFunction } from 'i18next';
import { deriveAngleLifetimeStats, type LogbookEntry } from '@boardsesh/profile-stats';

/**
 * Which OTHER angles (not the board's current one) the climber has sent or only
 * tried, for the collapsed Logbook summary's cross-angle clause. `sentAngles`
 * are angles with at least one send; `triedAngles` are angles with logged
 * attempts but no send. Both ascending — a send outranks a try, so an angle
 * never appears in both lists.
 */
export type OtherAngleActivity = {
  sentAngles: number[];
  triedAngles: number[];
};

/**
 * Partition a climb's logbook entries (already filtered to that climb) into the
 * angles sent vs. only-tried, excluding `currentAngle` (the board's angle, whose
 * counts the summary already shows). Reuses profile-stats' per-angle lifetime
 * roll-up, so a send at any angle counts as sent there.
 */
export function deriveOtherAngleActivity(entries: readonly LogbookEntry[], currentAngle: number): OtherAngleActivity {
  const sentAngles: number[] = [];
  const triedAngles: number[] = [];
  // deriveAngleLifetimeStats returns ascending by angle, so both lists inherit
  // that order without a re-sort.
  for (const stats of deriveAngleLifetimeStats(entries)) {
    if (stats.angle === currentAngle) {
      continue;
    }
    if (stats.sendCount > 0) {
      sentAngles.push(stats.angle);
    } else if (stats.totalTries > 0) {
      triedAngles.push(stats.angle);
    }
  }
  return { sentAngles, triedAngles };
}

/** Sends and attempt rows at one angle — the two counts the collapsed summary leads with. */
export type AngleTickCounts = {
  sends: number;
  attempts: number;
};

/**
 * Count a climb's sends and attempt rows at `angle` from its logbook entries
 * (already filtered to that climb). A flash is a send, and an attempt is one
 * logged row, not its tries — the same units as the denormalised
 * `userAscents` / `userAttempts` on the climb row, though not always the same
 * rows: the logbook drops Aurora twin duplicates and has no outbox ticks. These
 * follow the logbook, so a tick logged from the drawer is counted straight away.
 */
export function deriveAngleTickCounts(entries: readonly LogbookEntry[], angle: number): AngleTickCounts {
  let sends = 0;
  let attempts = 0;
  for (const entry of entries) {
    if (entry.angle !== angle) {
      continue;
    }
    if (entry.status === 'flash' || entry.status === 'send') {
      sends += 1;
    } else if (entry.status === 'attempt') {
      attempts += 1;
    }
  }
  return { sends, attempts };
}

type LogbookSummaryFacts = {
  /** The board's angle, which `sends`, `attempts` and `crewSenders` are counted at. */
  angle: number;
  sends: number;
  attempts: number;
  /** Followed climbers who sent it at this angle. */
  crewSenders: number;
  otherAngles: OtherAngleActivity;
};

/** The Logbook header's one line, e.g. "40° · 2 sends · 3 of your crew sent it". */
export function formatLogbookSummary(
  { angle, sends, attempts, crewSenders, otherAngles }: LogbookSummaryFacts,
  t: TFunction<'session'>,
): string {
  const sendsLabel = t('mobile.logbook.sendCount', { count: sends });
  const attemptsLabel = t('mobile.logbook.attemptCount', { count: attempts });
  let body: string;
  if (sends > 0 && attempts > 0) {
    body = t('mobile.logbook.summarySendsAndAttempts', { sends: sendsLabel, attempts: attemptsLabel });
  } else if (sends > 0) {
    body = sendsLabel;
  }
  // Attempts but no send yet — the "how often did I fight this" case, named as
  // unfinished business to invite the return.
  else if (attempts > 0) {
    body = t('mobile.logbook.summaryAttemptsNoSend', { attempts: attemptsLabel });
  } else {
    body = t('mobile.logbook.summaryUntried');
  }

  const line = t('mobile.logbook.summaryAnglePrefix', { angle, body });
  // Followed climbers who sent it at this angle. The climber's own status
  // stays first, so the one-line clamp never cuts it.
  const lead =
    crewSenders > 0
      ? t('mobile.logbook.summaryWithCrew', {
          body: line,
          crew: t('mobile.logbook.crewSent', { count: crewSenders }),
        })
      : line;

  const { sentAngles, triedAngles } = otherAngles;
  const formatAngles = (angles: number[]) => angles.map((otherAngle) => `${otherAngle}°`).join(', ');
  // At most 2 angles inline, then collapse to a count so the one line stays
  // scannable. A send elsewhere is the achievement, so its clause leads.
  const resolveSentClause = () => {
    if (sentAngles.length === 0) {
      return null;
    }
    if (sentAngles.length <= 2) {
      return t('mobile.logbook.otherAnglesSent', {
        angles: formatAngles(sentAngles),
      });
    }
    return t('mobile.logbook.otherAnglesSentCount', {
      count: sentAngles.length,
    });
  };
  const sentClause = resolveSentClause();
  const resolveTriedClause = () => {
    if (triedAngles.length === 0) {
      return null;
    }
    if (triedAngles.length <= 2) {
      return t('mobile.logbook.otherAnglesTried', {
        angles: formatAngles(triedAngles),
      });
    }
    return t('mobile.logbook.otherAnglesTriedCount', {
      count: triedAngles.length,
    });
  };
  const triedClause = resolveTriedClause();
  const clause = [sentClause, triedClause].filter(Boolean).join(' · ');

  return clause ? t('mobile.logbook.summaryWithOtherAngles', { body: lead, clause }) : lead;
}
