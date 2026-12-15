import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  STORY_NO_NOTICE,
  STORY_SUPPORT_NOTICE,
  STORY_WEEK_SUMMARY,
  STORY_YEAR_RECAP_NOTICE,
  storyImportNotice,
} from '../../dev/fixtures/home-notices';
import type { StoryModule, StoryRenderControls } from '../../dev/stories/types';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { nowMs } from '../../lib/clock';
import { HomeStory } from './Home.stories';
import { HomeNoticesView } from './HomeNotices';
import { HomeSectionFrame } from './HomeSectionFrame';
import { HomeWeekCardView } from './HomeWeekSection';

// Home's notices on 13 December, through the real one-at-a-time rule (`HomeNoticesView`): the year
// recap on its own, the two priority cases where a second notice also applies and stays hidden,
// and the whole Home with the year card above This week, to judge how much it pushes down.

const noop = () => {};

function ImportOverRecapStory({ onReady, onError }: StoryRenderControls) {
  const onArtReadinessChange = useCallback(
    (readiness: BoardArtReadiness) => {
      if (readiness === 'ready') {
        onReady();
      }
      if (readiness === 'failed') {
        onError(new Error('Story board art failed to render'));
      }
    },
    [onReady, onError],
  );
  return (
    <HomeNoticesView
      logbookImport={storyImportNotice(nowMs())}
      yearRecap={STORY_YEAR_RECAP_NOTICE}
      support={STORY_SUPPORT_NOTICE}
      onArtReadinessChange={onArtReadinessChange}
    />
  );
}

function WeekSection() {
  const { t } = useTranslation('feed');
  return (
    <HomeSectionFrame title={t('mobile.home.sections.week.title')} testID="home-section-week">
      <HomeWeekCardView summary={STORY_WEEK_SUMMARY} onOpenRecord={noop} />
    </HomeSectionFrame>
  );
}

const stories: StoryModule = {
  title: 'Home / Notices',
  stories: {
    yearRecap: {
      name: 'December: your 2026, ready to play',
      render: () => (
        <HomeNoticesView
          logbookImport={STORY_NO_NOTICE}
          yearRecap={STORY_YEAR_RECAP_NOTICE}
          support={STORY_NO_NOTICE}
        />
      ),
    },
    importOverRecap: {
      name: 'Import copying and year recap both apply: the import only',
      readiness: 'explicit',
      render: (controls) => <ImportOverRecapStory {...controls} />,
    },
    recapOverSupport: {
      name: 'Year recap and support card both apply: the recap only',
      render: () => (
        <HomeNoticesView
          logbookImport={STORY_NO_NOTICE}
          yearRecap={STORY_YEAR_RECAP_NOTICE}
          support={STORY_SUPPORT_NOTICE}
        />
      ),
    },
    homeWithRecap: {
      name: 'Home in December: the year card above This week',
      layout: 'fullscreen',
      tab: 'home',
      readiness: 'explicit',
      render: (controls) => (
        <HomeStory
          {...controls}
          notices={
            <HomeNoticesView
              logbookImport={STORY_NO_NOTICE}
              yearRecap={STORY_YEAR_RECAP_NOTICE}
              support={STORY_SUPPORT_NOTICE}
            />
          }
          sections={<WeekSection />}
        />
      ),
    },
  },
};
export default stories;
