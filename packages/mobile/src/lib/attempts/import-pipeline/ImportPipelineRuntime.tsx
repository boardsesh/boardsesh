import { useContext, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BoardPresenceClientContext } from '@boardsesh/board-presence-react';
import { GET_USER_ASCENTS_FEED_WITH_SESSIONS } from '@boardsesh/graphql/operations';
import { usePendingLogbookDeletes } from '../../../providers/logbook-delete-provider';
import { useSessionArtworkRequest } from '../../graphql/hooks/use-session-artwork-request';
import { useActiveBoard } from '../../graphql/use-active-board';
import { useKeepLaunchFlag } from '../../long-tasks/use-keep-launch-flag';
import type { NamedLog } from '../log-names';
import type { LogFeedPage } from '../match-inputs';
import { isBoundWall } from '../match-wall';
import { readSessionLogNames } from '../session-log-names';
import { followNewImports } from '../follow-new-imports';
import { useArchive, type Archive } from '../use-archive';
import { sessionLogNamesKey } from '../use-log-names';
import { pushBridge } from './bridge';
import { importWizardFlag, isImportWizardOn } from './flag';
import { importPipeline } from './pipeline';

/** The newest logs, as many as the first page of the logbook. */
const newestLogs = 20;

/** Hands the pipeline what only the providers know, and takes up what the last launch left. */
function ConnectPipeline({ archive }: { archive: Archive }) {
  const deletedTicks = usePendingLogbookDeletes();
  const { data: board } = useActiveBoard();
  const binding = useContext(BoardPresenceClientContext);
  const queryClient = useQueryClient();
  const request = useSessionArtworkRequest();
  // A new function on every render, and the pipeline looks again at whatever it waits for on every push.
  const latestRequest = useRef(request);
  useEffect(() => {
    latestRequest.current = request;
  }, [request]);
  const client = binding?.client;
  const boardId = board?.boardId ?? (board && binding && isBoundWall(board, binding) ? binding.boardId : null);
  useEffect(() => {
    const { owner } = archive;
    pushBridge({
      archive,
      deletedTicks,
      readFeedPages: async () => [
        await latestRequest.current<LogFeedPage>(GET_USER_ASCENTS_FEED_WITH_SESSIONS, {
          userId: owner,
          input: { statusMode: 'both', limit: newestLogs, offset: 0 },
        }),
      ],
      readSessionLogNames: (sessionId) =>
        queryClient.fetchQuery({
          queryKey: sessionLogNamesKey(archive, sessionId),
          staleTime: Infinity,
          queryFn: ({ signal }) => readSessionLogNames(archive, sessionId, signal),
        }),
      readKnownLogNames: (sessionId) => queryClient.getQueryData<NamedLog[]>(sessionLogNamesKey(archive, sessionId)),
      wall: client && board && boardId != null ? { client, boardId, board } : null,
    });
  }, [archive, board, boardId, client, deletedTicks, queryClient]);
  useEffect(() => {
    void importPipeline.resume();
    return () => pushBridge(null);
  }, [archive]);
  return null;
}

/** With the flag off it only keeps the flag's answer for the next launch, and hears of the imports of the review. */
export function ImportPipelineRuntime() {
  useKeepLaunchFlag('video-import-wizard', importWizardFlag);
  const archive = useArchive();
  useEffect(() => (archive ? followNewImports(archive) : undefined), [archive]);
  return archive && isImportWizardOn() ? <ConnectPipeline archive={archive} /> : null;
}
