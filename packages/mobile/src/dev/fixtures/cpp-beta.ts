import { formatGrade } from '@boardsesh/play-view';
import { matchClimbsToCaption, type BoardName } from '@boardsesh/shared-schema';
import type { StoryBoardPresentation } from './boards';
import { buildStoryAscents } from './ascents';
import { withoutStoryPlaceholders } from './climbs';

// Keep the exported sticker and the first selectable logbook row on the same climb.
const featuredClimbs: Partial<Record<BoardName, string>> = {
  kilter: 'Morning circuit',
  moonboard: 'WAIT HOLD ON',
  tension: "Casey's",
  spray: 'Black Pearl',
};

export function cppBetaClimb({ board, climbs }: StoryBoardPresentation) {
  const name = featuredClimbs[board.boardName];
  const climb = climbs.find((candidate) => candidate.name === name);
  if (!climb?.frames || !climb.difficulty || climb.boardType !== board.boardName || climb.layoutId !== board.layoutId) {
    throw new Error(`Missing beta climb for ${board.boardName}`);
  }
  return withoutStoryPlaceholders(climb);
}

export function buildCppBetaShare(presentation: StoryBoardPresentation) {
  const { board, label, spray } = presentation;
  const featured = cppBetaClimb(presentation);
  const climbs = [
    featured,
    ...presentation.climbs.filter((climb) => climb.uuid !== featured.uuid).map(withoutStoryPlaceholders),
  ];
  const ascents = buildStoryAscents({ ...presentation, climbs }).map((ascent) => ({
    ...ascent,
    hasBetaVideo: false,
  }));
  // Kilter and Tension captions quote names. The MoonBoard caption and the
  // manual Spray link leave the climber to pick their send from recent ascents.
  const quoted = board.boardName === 'kilter' || board.boardName === 'tension';
  const title = quoted ? `"${featured.name}"` : featured.name;
  const grade = formatGrade(featured.difficulty, 'v-grade', board.boardName);
  const caption = `${title} · ${grade} · ${board.angle}°\n${label}`;
  const suggestions = matchClimbsToCaption(
    caption,
    ascents.filter((ascent) => ascent.status !== 'attempt'),
  );
  return { board, spray, climbs, ascents, suggestions, caption };
}
