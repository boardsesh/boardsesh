import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { countFilteredHolds } from '@boardsesh/climb-filters';
import { useTranslation } from 'react-i18next';
import { BackHandler, View } from 'react-native';
import { useDebouncedSearchQuery } from '../../hooks/use-debounced-search-query';
import type { LoggedTick } from '../../lib/attempts/match-clips';
import { useLightScan } from './use-light-scan';
import { useLightTargets } from './use-light-targets';
import { useIsOffline } from '../../hooks/use-is-offline';
import { canCompareVideos } from '../../lib/video-compare/can-compare';
import { needsSignal } from '../../lib/which-climb/marked-holds';
import { projectOf, type ClimbItem } from '../../lib/which-climb/which-climb-list';
import { ReadableColumn } from '../ReadableColumn';
import { ActivityIndicator } from '../ActivityIndicator';
import type { LightSource } from './use-light-frame';
import { SheetTopBar } from '../SheetTopBar';
import { AskAngle, canBeUpInOtherWays } from './AskAngle';
import { ClimbRow } from './ClimbRow';
import { FrameTitles } from './FrameTitles';
import { EditorLayer } from './holds/EditorLayer';
import type { ClimbPick, FoundClimb } from './climb-pick';
import { useHoldSearch, type HoldSteps } from './use-hold-search';
import { useWhichClimb, type KnownClimbs } from './use-which-climb';
import { WhichClimbView } from './WhichClimbView';

const LightPicker = lazy(() => import('./LightPicker'));

export type WhichClimbProps = {
  title: string;
  /** `cancel` closes the whole screen, and Android's Back does that by itself. */
  leading: 'back' | 'cancel';
  onLeave: () => void;
  isFocused: boolean;
  /**
   * It came from another app and is on no climb yet. A log in the list is then what it goes on. Without this only
   * the climb of a log is meant, and at which angle the video was filmed is a question.
   */
  isShared?: boolean;
  /** The video, or the first of them, over the list. */
  video: ReactNode;
  lightSource?: LightSource;
  /** The same picture, larger, next to the question about the angle. */
  picture: ReactNode;
  /** When it was filmed. */
  when: string;
  known: KnownClimbs;
  /** How each log went, because a try and its send can have the same minute. */
  logs: ReadonlyMap<string, LoggedTick>;
  isBusy: boolean;
  busyLabel?: string;
  notice?: ReactNode;
  onChoose: (pick: ClimbPick) => void;
  /** Draws the screen that finds a climb by the holds lit in the video. Not there when nothing can play the video. */
  renderHolds?: (steps: HoldSteps) => ReactNode;
};

/** What a row stands for, before anybody was asked anything. */
function pickOf(item: ClimbItem, found: FoundClimb | undefined, isShared: boolean): ClimbPick {
  const project = projectOf(item);
  const climbName = project.climbName || found?.climb.name || '';
  if (item.kind === 'log' && !isShared) {
    return { project: { ...project, climbName, tickUuid: null, sessionId: null }, found };
  }
  return { project: { ...project, climbName }, log: item.kind === 'climb' ? undefined : item.log, found };
}

function isAngleOpen(item: ClimbItem, isShared: boolean): boolean {
  switch (item.kind) {
    case 'offer':
      return item.choice.needsAngle;
    case 'log':
      return !isShared;
    case 'climb':
      return true;
  }
}

/**
 * Which climb a video shows: what the phone can work out by itself first, then their logbook, and a search over
 * their boards. When a row doesn't say how the climb was up, that is asked: a question is better than a wrong match.
 */
export function WhichClimb({
  title,
  leading,
  onLeave,
  isFocused,
  isShared = false,
  video,
  lightSource,
  picture,
  when,
  known,
  logs,
  isBusy,
  busyLabel,
  notice,
  onChoose,
  renderHolds,
}: WhichClimbProps) {
  const { t: common } = useTranslation('common');
  const { t } = useTranslation('video');
  const isOffline = useIsOffline();
  const [text, setText] = useState('');
  const { debouncedSearchQuery: name } = useDebouncedSearchQuery(text);
  const targets = useLightTargets(!!lightSource && !!renderHolds && canCompareVideos);
  const {
    marked,
    scope,
    history,
    open: openHolds,
    clear,
    close: closeHolds,
    finish,
    steps,
  } = useHoldSearch(known, isOffline, targets);
  const list = useWhichClimb(known, name, isOffline, marked);
  const [asking, setAsking] = useState<ClimbPick>();
  const leaveScope = useCallback(() => {
    setAsking(undefined);
    closeHolds();
    clear();
  }, [clear, closeHolds]);
  const { scan, lights, closeScan } = useLightScan(scope, targets, lightSource, leaveScope);
  const isMarking = steps !== null;
  // The button counted the climbs of any name. One that they typed before would leave some of those out.
  const holdSteps = steps && {
    ...steps,
    lights: lights && { ...lights, active: isFocused && !isBusy, allowPair: !!history },
    onShow: (...found: Parameters<HoldSteps['onShow']>) => {
      setText('');
      steps.onShow(...found);
    },
  };
  const isAsking = asking !== undefined;
  const goBack = useCallback(() => {
    if (isAsking) {
      setAsking(undefined);
    } else if (scan) {
      closeScan();
    } else if (isMarking) {
      closeHolds();
    } else {
      onLeave();
    }
  }, [isAsking, scan, closeScan, isMarking, closeHolds, onLeave]);
  useEffect(() => {
    // Android's Back is the same as the one in the bar.
    if (!isFocused || !(isMarking || isAsking || isBusy || leading === 'back')) {
      return;
    }
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isBusy) {
        goBack();
      }
      return true;
    });
    return () => back.remove();
  }, [isFocused, isMarking, isAsking, isBusy, leading, goBack]);

  const settle = useCallback(
    (pick: ClimbPick) => {
      finish(!scan);
      onChoose(pick);
    },
    [finish, onChoose, scan],
  );
  const choose = useCallback(
    (item: ClimbItem, found: FoundClimb | undefined) => {
      const pick = pickOf(item, found, isShared);
      if (isAngleOpen(item, isShared) && canBeUpInOtherWays(pick.project)) {
        setAsking(pick);
      } else {
        settle(pick);
      }
    },
    [isShared, settle],
  );
  const renderClimb = useCallback(
    (item: ClimbItem) => {
      const tickUuid = item.kind === 'offer' ? item.choice.project.tickUuid : null;
      const status = tickUuid === null ? undefined : logs.get(tickUuid)?.status;
      return <ClimbRow item={item} status={status} localOnly={isMarking} disabled={isBusy} onChoose={choose} />;
    },
    [logs, isBusy, choose, isMarking],
  );

  const angle = asking && (
    <>
      <SheetTopBar
        title={title}
        leading={{ kind: 'back', onPress: goBack, disabled: isBusy }}
        trailing={{
          label: common('actions.done'),
          kind: 'confirm',
          prominent: true,
          onPress: () => settle(asking),
          disabled: isBusy,
          testID: 'which-climb-done',
        }}
      />
      {notice}
      <ReadableColumn style={{ flex: 1 }}>
        <AskAngle
          picture={picture}
          when={when}
          project={asking.project}
          onChange={(project) => setAsking({ ...asking, project })}
          disabled={isBusy}
        />
      </ReadableColumn>
    </>
  );

  if (holdSteps && renderHolds) {
    const isCovered = !!scan || isAsking;
    return (
      <View style={{ flex: 1 }}>
        <FrameTitles input={lights} renderClimb={renderClimb}>
          <EditorLayer key={lightSource?.key} covered={isCovered}>
            {renderHolds(holdSteps)}
          </EditorLayer>
          {scan && lightSource ? (
            <EditorLayer covered={isAsking}>
              <SheetTopBar title={t('lights.title')} leading={{ kind: 'back', disabled: isBusy, onPress: goBack }} />
              {!isAsking && notice}
              {isFocused && (
                <Suspense fallback={<ActivityIndicator accessibilityLabel={t('share.loading')} />}>
                  <LightPicker
                    {...scan}
                    source={lightSource}
                    history={history}
                    renderClimb={renderClimb}
                    disabled={isBusy || isAsking}
                  />
                </Suspense>
              )}
            </EditorLayer>
          ) : null}
        </FrameTitles>
        {angle}
      </View>
    );
  }
  if (angle) {
    return angle;
  }
  return (
    <WhichClimbView
      title={title}
      leading={{ kind: leading, onPress: onLeave }}
      notice={notice}
      video={video}
      isShared={isShared}
      text={text}
      onChangeText={setText}
      name={name}
      list={list}
      holds={
        renderHolds && openHolds && canCompareVideos
          ? {
              count: countFilteredHolds(marked?.holds),
              needsSignal: marked !== null && needsSignal(marked.holds),
              onOpen: openHolds,
              onClear: clear,
            }
          : undefined
      }
      isOffline={isOffline}
      isBusy={isBusy}
      busyLabel={busyLabel}
      renderClimb={renderClimb}
    />
  );
}
