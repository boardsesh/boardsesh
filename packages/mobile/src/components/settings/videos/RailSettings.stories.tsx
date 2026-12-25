import { useMemo, useState } from 'react';
import type { ComponentStory, StoryModule } from '../../../dev/stories/types';
import type { SectionLayoutRecord } from '../../../lib/section-layout';
import { createSectionLayoutStore } from '../../../lib/section-layout-store';
import { RAIL_BUTTONS, type OfferedRailButtons } from '../../../lib/video-rail';
import { MoreForm } from '../../MoreForm';
import { useRailSection } from './use-rail-settings';

type Scene = { offered?: OfferedRailButtons; chosen?: SectionLayoutRecord | null };

/** The section on a page of its own. What is changed here stays in the story. */
function RailPage({ offered = { comments: true, compare: true, climbLater: true }, chosen = null }: Scene) {
  const [store] = useState(() => {
    let kept = chosen;
    return createSectionLayoutStore({ spec: RAIL_BUTTONS, read: () => kept, write: (record) => void (kept = record) });
  });
  const section = useRailSection(offered, store);
  const model = useMemo(() => ({ sections: [section] }), [section]);
  return <MoreForm model={model} />;
}

const page = (name: string, scene: Scene = {}): ComponentStory => ({
  name,
  layout: 'fullscreen',
  render: () => <RailPage {...scene} />,
});

const stories: StoryModule = {
  title: 'Settings / Videos, buttons beside a video',
  stories: {
    untouched: page('Nothing changed'),
    changed: page('Another order, Compare hidden', {
      chosen: { version: 1, order: ['climb', 'comments', 'like', 'compare'], visible: { compare: false } },
    }),
    fewer: page('Without comments, Compare and Climb later', {
      offered: { comments: false, compare: false, climbLater: false },
    }),
  },
};
export default stories;
