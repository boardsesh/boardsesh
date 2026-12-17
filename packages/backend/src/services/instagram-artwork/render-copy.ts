import { normalizeOgCardText } from '@boardsesh/board-render/validation';
import { plural, recapMonthLabel, recapSaysSoFar } from '../og-family/profile-recap-model';
import type { ArtworkModel } from './model';

type Metric = { label: string; text: string };

export type ArtworkCopy = {
  eyebrow: string;
  headline: string;
  metrics: Metric[];
};

function count(amount: number): string {
  return amount.toLocaleString('en-US');
}

function duration(minutes: number | null): string {
  if (minutes === null) {
    return '–';
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const remaining = minutes % 60;
  return `${Math.floor(minutes / 60)}h${remaining ? ` ${remaining}m` : ''}`;
}

export function artworkCopy(model: ArtworkModel, card: boolean): ArtworkCopy {
  switch (model.kind) {
    case 'climb': {
      const metrics = [
        { label: 'Grade', text: model.grade ?? '–' },
        { label: 'Angle', text: `${model.angle}°` },
      ];
      if (card && model.setter) {
        metrics.push({ label: 'Setter', text: normalizeOgCardText(model.setter, 32) });
      }
      return {
        eyebrow: model.board,
        headline: normalizeOgCardText(model.name, 64) || 'Climb',
        metrics,
      };
    }
    case 'playlist': {
      const metrics = [{ label: model.climbCount === 1 ? 'Climb' : 'Climbs', text: count(model.climbCount) }];
      if (card && model.gradeRange) {
        metrics.push({ label: 'Grades', text: model.gradeRange });
      }
      return {
        eyebrow: 'Playlist',
        headline: normalizeOgCardText(model.name, 64) || 'Untitled',
        metrics,
      };
    }
    case 'profile': {
      const metrics = [
        { label: 'Sends', text: count(model.sends) },
        { label: 'Hardest', text: model.hardest ?? '–' },
      ];
      if (card) {
        metrics.splice(1, 0, { label: 'Flashes', text: count(model.flashes) });
      }
      return {
        eyebrow: 'Climber profile',
        headline: normalizeOgCardText(model.name, 64) || 'Climber',
        metrics,
      };
    }
    case 'session': {
      const metrics = [
        { label: 'Hardest', text: model.hardest ?? '–' },
        { label: 'Duration', text: duration(model.durationMinutes) },
      ];
      if (model.crew) {
        metrics.unshift({ label: 'Climbers', text: count(model.crew.count) });
      } else if (card) {
        metrics.unshift({ label: 'Flashes', text: count(model.flashes) });
      }
      return {
        eyebrow: model.crew ? 'Crew session' : 'My session',
        headline: plural(model.sends, 'send', 'sends'),
        metrics,
      };
    }
    case 'month':
    case 'year': {
      const { sessions, climbingDays, flashes } = model.recap;
      const metrics = [{ label: 'Sessions', text: count(sessions) }];
      if (card) {
        metrics.push({ label: 'Days climbed', text: count(climbingDays) }, { label: 'Flashes', text: count(flashes) });
      }
      metrics.push({ label: 'Hardest', text: model.hardest ?? '–' });
      const period = model.kind === 'month' ? recapMonthLabel(model.recap.month) : String(model.recap.year);
      const soFar = model.kind === 'month' ? recapSaysSoFar(model.recap) : model.recap.soFar;
      return {
        eyebrow: soFar ? `${period} so far` : period,
        headline: plural(model.recap.sends, 'send', 'sends'),
        metrics,
      };
    }
  }
}
