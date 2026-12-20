import { deriveSaveSheet } from '@boardsesh/create-climb-react';
import { StorySurface, StoryVariant } from '../../dev/stories/StoryCanvas';
import type { StoryModule } from '../../dev/stories/types';
import { CreateSaveSheetView } from '../create-climb/CreateSaveSheet';

const noop = () => {};

/** The create-climb Save sheet's rows, as a setter sees them, with the draft line for this board. */
function SaveRows({
  sprayWall,
  sprayWallPublic = false,
  partnerAppsEnabled = true,
}: {
  sprayWall: boolean;
  sprayWallPublic?: boolean;
  partnerAppsEnabled?: boolean;
}) {
  return (
    <StorySurface>
      <CreateSaveSheetView
        model={deriveSaveSheet({ saved: null, sprayWall })}
        context={{ sprayWall, sprayWallPublic, partnerAppsEnabled }}
        onPick={noop}
      />
    </StorySurface>
  );
}

const stories: StoryModule = {
  title: 'Connected apps / Notes for setters (#7387)',
  stories: {
    draftNote: {
      name: 'Save sheet on a board, partner apps on',
      render: () => (
        <StoryVariant label="Kilter board">
          <SaveRows sprayWall={false} />
        </StoryVariant>
      ),
    },
    wallDraftNote: {
      name: 'Save sheet on a public Spraywall, partner apps on',
      render: () => (
        <StoryVariant label="Public Spraywall">
          <SaveRows sprayWall sprayWallPublic />
        </StoryVariant>
      ),
    },
    draftNoteOff: {
      name: 'Save sheet on a board, partner apps off',
      render: () => (
        <StoryVariant label="Kilter board">
          <SaveRows sprayWall={false} partnerAppsEnabled={false} />
        </StoryVariant>
      ),
    },
  },
};

export default stories;
