// The full logbook's surroundings, stood in: the native sheet and its virtualised
// list, the note composer, the logbook and the connection. The days, the rows,
// the headline and the chart stay real. Import before the sheet.
import { useImperativeHandle, type ReactNode, type Ref } from 'react';
import { vi } from 'vitest';
import type { NoteDrafts } from '../../use-note-drafts';
import type { LogbookNoteTarget } from '../../use-logbook-note-sheet';

vi.mock('react-native', async () => (await import('../../../climbers/__tests__/helpers/native-stubs')).reactNative);
vi.mock('../../use-own-log-videos', () => import('../../../../../../test/log-videos-stub'));
vi.mock('react-i18next', () => import('../../../climbers/__tests__/helpers/english'));
vi.mock('../../../../Text', async () => (await import('../../../climbers/__tests__/helpers/native-stubs')).text);
vi.mock('../../../../Icon', async () => (await import('../../../climbers/__tests__/helpers/native-stubs')).icon);
vi.mock(
  '../../../../PressableSurface',
  async () => (await import('../../../climbers/__tests__/helpers/native-stubs')).pressable,
);
vi.mock('../../../../../providers/theme-provider', () => ({
  useTheme: () => ({
    variant: 'liquidGlass',
    brandColors: { primary: '#9784FF', success: '#34D399' },
    systemColors: { label: '#fff', secondaryLabel: '#aaa', tertiaryLabel: '#666', fill: '#333', accent: '#9784FF' },
  }),
}));
// Every row asks for the grade format, so this counts the rows that were drawn
// (and the sheet itself, for its subtitle).
const drawn = vi.hoisted(() => ({ count: 0 }));
vi.mock('../../../../../hooks/use-grade-format', async () => {
  const { gradeFormat } = await import('../../../climbers/__tests__/helpers/native-stubs');
  return {
    useGradeFormat: () => {
      drawn.count += 1;
      return gradeFormat.useGradeFormat();
    },
  };
});
vi.mock('../../../../../hooks/use-window-bottom-inset', () => ({ useWindowBottomInset: () => 34 }));
vi.mock('../../../../../hooks/use-local-climb-ticks', () => ({ useLocalClimbTicks: () => undefined }));
vi.mock('../../../../../lib/clock', () => ({ nowMs: () => Date.parse('2026-06-22T12:00:00Z') }));
const connectivity = vi.hoisted(() => ({ offline: false }));
vi.mock('../../../../../lib/connectivity/use-connectivity', () => ({
  useConnectivityField: () => connectivity.offline,
}));
// Every question on screen reports itself at once.
vi.mock('../../../../../lib/offline-nudges/use-viewport-exposure', async () => {
  const { useEffect } = await import('react');
  return {
    useViewportExposure: (enabled: boolean, onExposed: () => void) => {
      useEffect(() => {
        if (enabled) {
          onExposed();
        }
      }, [enabled, onExposed]);
      return { viewRef: null, onLayout: () => {} };
    },
  };
});

type ListProps = {
  data: Array<{ key: string }>;
  renderItem: (info: { item: { key: string } }) => ReactNode;
  keyExtractor: (item: { key: string }) => string;
  ListHeaderComponent?: ReactNode;
  contentContainerStyle?: unknown;
};
const list = vi.hoisted(() => ({ props: null as unknown as ListProps }));
vi.mock('@expo/ui/community/bottom-sheet', () => ({
  BottomSheetFlatList: (props: ListProps) => {
    list.props = props;
    return (
      <div data-testid="list">
        {props.ListHeaderComponent}
        {props.data.map((item) => (
          <div key={props.keyExtractor(item)}>{props.renderItem({ item })}</div>
        ))}
      </div>
    );
  },
}));
type SheetProps = {
  ref?: Ref<unknown>;
  header: ReactNode;
  children: ReactNode;
  visible: boolean;
  snapPoints: string[];
  onPresented?: () => void;
  bodyClearsBottomInset?: boolean;
  onClose: () => void;
  onFullyDismissed?: () => void;
};
const sheet = vi.hoisted(() => ({ props: null as unknown as SheetProps }));
vi.mock('../../../../ModalSheet', () => ({
  ModalSheet: (props: SheetProps) => {
    sheet.props = props;
    useImperativeHandle(props.ref, () => ({ sheetId: 'full-logbook-sheet' }));
    return (
      <section>
        {props.header}
        {props.children}
      </section>
    );
  },
}));
vi.mock('../../../../SheetTopBar', () => ({
  SheetTopBar: (props: { title: string; subtitle?: string; leading: { kind: string; onPress: () => void } }) => (
    <header>
      <button type="button" onClick={props.leading.onPress}>
        {props.leading.kind}
      </button>
      <h1>{props.title}</h1>
      <p>{props.subtitle}</p>
    </header>
  ),
}));
type ComposerProps = { target: LogbookNoteTarget | null; parentSheetId?: string; drafts: NoteDrafts };
const composer = vi.hoisted(() => ({ props: null as ComposerProps | null }));
vi.mock('../../LogbookNoteSheet', () => ({
  LogbookNoteSheet: (props: ComposerProps) => {
    composer.props = props;
    return null;
  },
}));

const logbookState = vi.hoisted(() => ({
  logbook: [] as unknown[],
  fetchedUuids: new Set<string>(['climb-1', 'climb-2']) as ReadonlySet<string>,
  error: null as Error | null,
  refetch: vi.fn(),
}));
const asked = vi.hoisted(() => ({ climbUuids: [] as string[] }));
vi.mock('@boardsesh/board-react', () => ({
  useLogbook: (_boardName: string, climbUuids: string[]) => {
    asked.climbUuids.push(...climbUuids);
    return logbookState;
  },
}));

export { asked, composer, connectivity, drawn, list, logbookState, sheet };

export function resetFullSheetStubs() {
  asked.climbUuids = [];
  composer.props = null;
  logbookState.logbook = [];
  logbookState.fetchedUuids = new Set(['climb-1', 'climb-2']);
  logbookState.error = null;
  logbookState.refetch.mockClear();
  connectivity.offline = false;
}
