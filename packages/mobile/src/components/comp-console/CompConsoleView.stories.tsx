import {
  STORY_CONSOLE_BREAK,
  STORY_CONSOLE_FINISHED,
  STORY_CONSOLE_IDLE,
  STORY_CONSOLE_LIVE,
  STORY_CONSOLE_SUGGEST_NEXT,
} from '../../dev/fixtures/comp-console';
import type { StoryModule } from '../../dev/stories/types';
import type { ConsoleCategoryRow } from '../../lib/comps/comp-console-model';
import { CompConsoleView } from './CompConsoleView';
import { CompFollowerCard } from './CompFollowerCard';
import type { CompNotice } from './CompNotices';

const noop = () => {};

const CONFLICT: CompNotice = { id: 'story-conflict', line: 'Someone else moved the comp. Showing the latest.' };

function Console({
  rows,
  isHost = true,
  notice = null,
}: {
  rows: ConsoleCategoryRow[];
  isHost?: boolean;
  notice?: CompNotice | null;
}) {
  return (
    <CompConsoleView
      rows={rows}
      isHost={isHost}
      pendingMove={null}
      notice={notice}
      onDismissNotice={noop}
      onMove={noop}
      onOpenPad={noop}
      follower={
        <CompFollowerCard
          marked
          phase="following"
          onCompBoard
          boardName="Kilter Original"
          onToggle={noop}
          onRetake={noop}
        />
      }
    />
  );
}

const stories: StoryModule = {
  title: 'Comp console / Console',
  stories: {
    idle: {
      name: 'Host, before the start',
      layout: 'fullscreen',
      render: () => <Console rows={STORY_CONSOLE_IDLE} />,
    },
    live: {
      name: 'Host, Open live on climb 2',
      layout: 'fullscreen',
      render: () => <Console rows={STORY_CONSOLE_LIVE} />,
    },
    suggestNext: {
      name: 'Host, everyone through: Next climb leads',
      layout: 'fullscreen',
      render: () => <Console rows={STORY_CONSOLE_SUGGEST_NEXT} />,
    },
    break: {
      name: 'Host, Open on a break',
      layout: 'fullscreen',
      render: () => <Console rows={STORY_CONSOLE_BREAK} />,
    },
    finished: {
      name: 'Host, Open finished',
      layout: 'fullscreen',
      render: () => <Console rows={STORY_CONSOLE_FINISHED} />,
    },
    conflict: {
      name: 'Host, someone else moved first',
      layout: 'fullscreen',
      render: () => <Console rows={STORY_CONSOLE_LIVE} notice={CONFLICT} />,
    },
    judge: {
      name: 'Judge, read-only',
      layout: 'fullscreen',
      render: () => <Console rows={STORY_CONSOLE_LIVE} isHost={false} />,
    },
  },
};
export default stories;
