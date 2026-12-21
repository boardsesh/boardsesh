import {
  STORY_PAD_CLIMBER_UP,
  STORY_PAD_LAST_LIFE,
  STORY_PAD_OUTBOX_WAITING,
  STORY_PAD_REFUSED,
} from '../../dev/fixtures/comp-console';
import type { StoryModule } from '../../dev/stories/types';
import type { JudgePadModel } from '../../lib/comps/comp-judge-pad-model';
import { JudgePadView, type PadUndoNotice } from './JudgePadView';

const noop = () => {};

function Pad({
  model,
  waitingCount = 0,
  undoNotice = null,
}: {
  model: JudgePadModel;
  waitingCount?: number;
  undoNotice?: PadUndoNotice | null;
}) {
  return (
    <JudgePadView
      model={model}
      waitingCount={waitingCount}
      blocked={false}
      signedIn
      undoNotice={undoNotice}
      onFell={noop}
      onSent={noop}
      onWithdraw={noop}
      onUndoTap={noop}
      onUndoNotice={noop}
      onDismissUndo={noop}
      onDismissRefusal={noop}
      onRetry={noop}
      onDiscard={noop}
    />
  );
}

const UNDO_NOTICE: PadUndoNotice = { tapId: 'story-tap-3', message: 'Fell: Sam Okafor', nonce: 1 };

const stories: StoryModule = {
  title: 'Comp console / Judge pad',
  stories: {
    climberUp: {
      name: 'Sam up on climb 2, two lives left',
      layout: 'fullscreen',
      render: () => <Pad model={STORY_PAD_CLIMBER_UP} />,
    },
    lastLife: {
      name: 'Ana on her last life',
      layout: 'fullscreen',
      render: () => <Pad model={STORY_PAD_LAST_LIFE} />,
    },
    undoVisible: {
      name: 'Undo after a fall',
      layout: 'fullscreen',
      render: () => <Pad model={STORY_PAD_CLIMBER_UP} undoNotice={UNDO_NOTICE} />,
    },
    outboxWaiting: {
      name: 'Three taps waiting to send',
      layout: 'fullscreen',
      render: () => <Pad model={STORY_PAD_OUTBOX_WAITING} waitingCount={3} />,
    },
    refused: {
      name: 'Two taps the server turned down',
      layout: 'fullscreen',
      render: () => <Pad model={STORY_PAD_REFUSED} />,
    },
  },
};
export default stories;
