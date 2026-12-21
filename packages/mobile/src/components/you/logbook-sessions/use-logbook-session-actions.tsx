// What a Logbook session header and summary do (verdict §2.3). A tap opens
// session detail in the current stack, or the running session screen when the
// session is your live one on this phone. A long-press on your own logbook's
// header offers Share recap, plus Rename and Edit session when you created the
// session (`viewerCanEdit`, the rule the server's updateSession applies): the
// same sheet and link session detail uses. The sheet host is returned as `overlay` so the list mounts it
// once, not per row.

import { logbookSessionOpened, type LogbookSessionOpenSource } from '@boardsesh/analytics';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { track } from '../../../lib/analytics';
import { WEB_BASE_URL } from '../../../lib/env';
import { useSessionDetail } from '../../../lib/graphql/hooks/use-session-detail';
import { sessionDetailHref } from '../../../lib/routing/session-detail-href';
import { useHighlightShare } from '../../../hooks/use-highlight-share';
import { useShortShareLink } from '../../../hooks/use-short-share-link';
import { buildSessionRecapOgImageUrl, prewarmShareCaches } from '../../../lib/share-prewarm';
import { useQueueSessionId } from '../../../providers/queue-provider';
import { useToast } from '../../../providers/toast-provider';
import type { AppMenuAction } from '../../AppMenu.types';
import { SessionEditSheet } from '../../session/SessionEditSheet';
import type { LogbookParent } from './logbook-session-labels';

export type LogbookSessionActions = {
  /** Header or summary tap. A day group (no session) does nothing. */
  open: (parent: LogbookParent, source: LogbookSessionOpenSource) => void;
  /** A header's long-press menu: none on another climber's logbook, Share only on a session you did not create. */
  menuActionsFor: (parent: LogbookParent) => AppMenuAction[];
  selectMenuAction: (parent: LogbookParent, index: number) => void;
  /** The phone's running session: its header reads "Now" and a tap opens it (`isRunningHere`). */
  runningSessionId: string | null;
};

type EditTarget = { sessionId: string; focusName: boolean };

type MenuKind = 'rename' | 'edit' | 'share';
const EDITOR_MENU: readonly MenuKind[] = ['rename', 'edit', 'share'];
const SHARE_MENU: readonly MenuKind[] = ['share'];
const NO_MENU: readonly MenuKind[] = [];
const NO_MENU_ACTIONS: AppMenuAction[] = [];

/** The running session screen when the live session is this phone's, otherwise session detail. */
export function isRunningHere(parent: LogbookParent, runningSessionId: string | null): boolean {
  return !!parent.summary?.isLive && !!parent.sessionId && parent.sessionId === runningSessionId;
}

export function useLogbookSessionActions({ viewerIsOwner }: { viewerIsOwner: boolean }): {
  actions: LogbookSessionActions;
  overlay: ReactNode;
} {
  const { t } = useTranslation('you');
  const { t: tSession } = useTranslation('session');
  const router = useRouter();
  const { sessionId: runningSessionId } = useQueueSessionId();
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);

  const open = useCallback(
    (parent: LogbookParent, source: LogbookSessionOpenSource) => {
      const { sessionId } = parent;
      if (!parent.openable || !sessionId) {
        return;
      }
      // Only your own Logbook shows the Live pill, so only there does a tap jump to the running session.
      const live = viewerIsOwner && isRunningHere(parent, runningSessionId);
      const { name, properties } = logbookSessionOpened({ source, own: viewerIsOwner, live });
      track(name, properties);
      if (live) {
        router.navigate('/(tabs)/record');
        return;
      }
      router.push(sessionDetailHref(sessionId));
    },
    [router, runningSessionId, viewerIsOwner],
  );

  // Which items a header offers. Each list is built once, so a header's props stay stable.
  const menuKindsFor = useCallback(
    (parent: LogbookParent): readonly MenuKind[] => {
      if (!viewerIsOwner) {
        return NO_MENU;
      }
      return parent.summary?.viewerCanEdit ? EDITOR_MENU : SHARE_MENU;
    },
    [viewerIsOwner],
  );
  const menus = useMemo(() => {
    const item: Record<MenuKind, AppMenuAction> = {
      rename: { label: t('mobile.logbook.session.rename'), systemIcon: 'pencil' },
      edit: { label: tSession('detail.editSession'), systemIcon: 'square.and.pencil' },
      share: { label: t('mobile.logbook.session.shareRecap'), systemIcon: 'square.and.arrow.up' },
    };
    return { editor: EDITOR_MENU.map((kind) => item[kind]), share: SHARE_MENU.map((kind) => item[kind]) };
  }, [t, tSession]);
  const menuActionsFor = useCallback(
    (parent: LogbookParent): AppMenuAction[] => {
      const kinds = menuKindsFor(parent);
      if (kinds === EDITOR_MENU) {
        return menus.editor;
      }
      return kinds === SHARE_MENU ? menus.share : NO_MENU_ACTIONS;
    },
    [menuKindsFor, menus],
  );

  const { showToast } = useToast();
  const openHighlight = useHighlightShare();
  const shareLink = useShortShareLink();
  const shareSession = useCallback(
    async (sessionId: string, summary: LogbookParent['summary']) => {
      const url = `${WEB_BASE_URL}/session/${encodeURIComponent(sessionId)}`;
      if (openHighlight && summary?.viewerCanShareArtwork && !summary.isLive) {
        const outcome = await openHighlight({
          target: { kind: 'session', id: sessionId, scope: summary.participantCount > 1 ? 'both' : 'personal' },
          url,
        });
        if (outcome !== 'more') {
          return;
        }
      }
      const ogImageUrl = buildSessionRecapOgImageUrl(sessionId);
      // Start the recap card's render without delaying the share sheet.
      if (ogImageUrl) {
        void prewarmShareCaches(url, ogImageUrl);
      }
      void shareLink({ url, message: tSession('detail.shareText') }, !summary?.isLive).then(
        (result) => {
          if (result === 'copied') {
            showToast(tSession('detail.shareSuccess'), 'success');
          }
        },
        () => showToast(tSession('detail.shareError'), 'error'),
      );
    },
    [showToast, tSession, openHighlight, shareLink],
  );

  const selectMenuAction = useCallback(
    (parent: LogbookParent, index: number) => {
      const { sessionId } = parent;
      const kind = menuKindsFor(parent)[index];
      if (!sessionId || !kind) {
        return;
      }
      if (kind === 'share') {
        void shareSession(sessionId, parent.summary);
        return;
      }
      setEditTarget({ sessionId, focusName: kind === 'rename' });
    },
    [menuKindsFor, shareSession],
  );

  const closeEdit = useCallback(() => setEditTarget(null), []);
  const actions = useMemo(
    () => ({ open, menuActionsFor, selectMenuAction, runningSessionId }),
    [open, menuActionsFor, selectMenuAction, runningSessionId],
  );
  const overlay = editTarget ? (
    <LogbookSessionEditHost
      key={editTarget.sessionId}
      sessionId={editTarget.sessionId}
      focusName={editTarget.focusName}
      onClose={closeEdit}
    />
  ) : null;
  return { actions, overlay };
}

/**
 * The Logbook's summary has no recap, so the sheet waits for session detail
 * (usually cached from a visit) and seeds both fields from it.
 */
function LogbookSessionEditHost({
  sessionId,
  focusName,
  onClose,
}: {
  sessionId: string;
  focusName: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const { data: session, isError } = useSessionDetail(sessionId);
  // Offline or a server error: say so and let go, so the menu tap never does nothing.
  useEffect(() => {
    if (isError && !session) {
      showToast(t('summary.loadErrorTitle'), 'error');
      onClose();
    }
  }, [isError, session, showToast, t, onClose]);
  return (
    <SessionEditSheet
      visible={!!session}
      sessionId={sessionId}
      currentName={session?.sessionName ?? null}
      currentNotes={session?.notes ?? null}
      focusName={focusName}
      onClose={onClose}
    />
  );
}
