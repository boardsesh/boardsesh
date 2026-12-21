import { StyleSheet, View } from 'react-native';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations';
import { STORY_COMP_BREAK, STORY_COMP_LIVE } from '../../dev/fixtures/comp-live';
import { StorySurface, StoryVariant } from '../../dev/stories/StoryCanvas';
import type { StoryModule } from '../../dev/stories/types';
import { spacing } from '../../theme/tokens';
import { WallControlButton } from './WallControlButton';
import { resolveWallControl, type WallControlModel } from './wall-control';
import { resolveCompWallGate, withCompWallControl, type CompWallViewer } from './wall-control-comp';

// The wall button while a comp runs on the board (epic #8916, slice 7). Every
// variant goes through the real rule (`resolveCompWallGate`, then
// `withCompWallControl`): a climber sees "Comp on this board" during a live
// category, the button is itself again in a break, and staff and the phone
// lighting the board are never held back.

const noop = () => {};

const PRESS_ACTIONS = { connect: 'connect', put_on_wall: 'noop', lit: 'disconnect' } as const;

function baseModel(kind: keyof typeof PRESS_ACTIONS): WallControlModel {
  const selfHolds = kind === 'lit';
  return resolveWallControl({
    commitButton: kind === 'put_on_wall' ? 'putOnWall' : null,
    pressAction: PRESS_ACTIONS[kind],
    holderIsAuthoritative: false,
    localConnected: selfHolds,
    pending: false,
    displayedLit: selfHolds,
    offWall: false,
    wallHeldLocally: false,
    holderIsSelfAccount: false,
    selfFace: { name: 'You', avatarUrl: null },
    crewFace: { name: 'Sam', avatarUrl: null },
    confirmArmed: false,
    commitLabel: 'putOnWall',
    otherClimbLit: false,
    writing: false,
    navigationCommits: true,
    driveMode: 'off',
  });
}

const CLIMBER: CompWallViewer = { kind: 'known', userId: 'story-climber', role: null };
const JUDGE: CompWallViewer = { kind: 'known', userId: 'story-judge-1', role: 'judge' };
const HOST: CompWallViewer = { kind: 'known', userId: 'story-host', role: 'host' };

function withComp(
  model: WallControlModel,
  snapshot: CompLiveSnapshot,
  viewer: CompWallViewer,
  lightingDevice = false,
): WallControlModel {
  const gate = resolveCompWallGate({
    flagEnabled: true,
    boardUuid: snapshot.comp.boardUuid,
    snapshot,
    viewer,
    lightingDevice,
    offline: false,
  });
  return withCompWallControl(model, gate);
}

type Variant = { label: string; model: WallControlModel };

function VariantStack({ variants }: { variants: readonly Variant[] }) {
  return (
    <View style={styles.stack}>
      {variants.map((variant) => (
        <StoryVariant key={variant.label} label={variant.label}>
          <StorySurface>
            <View style={styles.buttonRow}>
              <WallControlButton model={variant.model} onPress={noop} onLongPress={noop} />
            </View>
          </StorySurface>
        </StoryVariant>
      ))}
    </View>
  );
}

const COMP_STATE: readonly Variant[] = [
  { label: 'Climber, no link: Comp on this board', model: withComp(baseModel('connect'), STORY_COMP_LIVE, CLIMBER) },
  {
    label: 'Climber with a climb to put up: Comp on this board',
    model: withComp(baseModel('put_on_wall'), STORY_COMP_LIVE, CLIMBER),
  },
  {
    label: 'Signed out: Comp on this board',
    model: withComp(baseModel('connect'), STORY_COMP_LIVE, { kind: 'signed_out' }),
  },
];

const DURING_BREAK: readonly Variant[] = [
  { label: 'Break: Connect board as usual', model: withComp(baseModel('connect'), STORY_COMP_BREAK, CLIMBER) },
  {
    label: 'Break: Put on board as usual',
    model: withComp(baseModel('put_on_wall'), STORY_COMP_BREAK, CLIMBER),
  },
];

const AS_STAFF: readonly Variant[] = [
  {
    label: 'Judge during a live category: Connect board',
    model: withComp(baseModel('connect'), STORY_COMP_LIVE, JUDGE),
  },
  { label: 'Host during a live category: Connect board', model: withComp(baseModel('connect'), STORY_COMP_LIVE, HOST) },
  {
    label: 'Role still loading: never held back',
    model: withComp(baseModel('connect'), STORY_COMP_LIVE, { kind: 'pending' }),
  },
  {
    label: 'This phone lights the board: Disconnect board',
    model: withComp(baseModel('lit'), STORY_COMP_LIVE, CLIMBER, true),
  },
];

const stories: StoryModule = {
  title: 'Comps / Wall button',
  stories: {
    compState: { name: 'Live category: Comp on this board', render: () => <VariantStack variants={COMP_STATE} /> },
    duringBreak: { name: 'During a break: the usual button', render: () => <VariantStack variants={DURING_BREAK} /> },
    asStaff: {
      name: 'Staff and the lighting phone are never held back',
      render: () => <VariantStack variants={AS_STAFF} />,
    },
  },
};
export default stories;

const styles = StyleSheet.create({
  stack: { gap: spacing[5] },
  // The width of a 375pt phone's row, so the stories show the real fit.
  buttonRow: { flexDirection: 'row', width: 343 },
});
