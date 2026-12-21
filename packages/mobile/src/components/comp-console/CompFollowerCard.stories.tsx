import type { StoryModule } from '../../dev/stories/types';
import type { FollowerPhase } from '../../lib/comps/comp-follower-machine';
import { CompFollowerCard } from './CompFollowerCard';

const noop = () => {};

function Card({ phase, onCompBoard = true }: { phase: FollowerPhase; onCompBoard?: boolean }) {
  return (
    <CompFollowerCard
      marked
      phase={phase}
      onCompBoard={onCompBoard}
      boardName="Kilter Original"
      onToggle={noop}
      onRetake={noop}
    />
  );
}

const stories: StoryModule = {
  title: 'Comp console / Lighting',
  stories: {
    boardTaken: {
      name: 'Another phone took the board',
      render: () => <Card phase="taken" />,
    },
    following: {
      name: 'Lighting each climb',
      render: () => <Card phase="following" />,
    },
    otherBoard: {
      name: 'Another board is open on this phone',
      render: () => <Card phase="off" onCompBoard={false} />,
    },
  },
};
export default stories;
