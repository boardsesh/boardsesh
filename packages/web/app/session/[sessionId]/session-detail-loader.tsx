'use client';

import type { ReactNode } from 'react';
import type { SessionWorkoutResult } from '@boardsesh/graphql/operations/session-workouts';
import { useSessionDetail } from '@/app/hooks/use-session-detail';
import SessionDetailContent from './session-detail-content';
import { SessionDetailStatus } from './session-detail-status';

type Props = { sessionId: string; workouts: SessionWorkoutResult[]; preview: ReactNode };

export default function SessionDetailLoader({ sessionId, workouts, preview }: Props) {
  const { session, isLoading, isError, retry } = useSessionDetail({ sessionId });
  if (session) {
    return <SessionDetailContent session={session} sessionId={sessionId} workouts={workouts} />;
  }
  return (
    <>
      {isLoading && preview}
      <SessionDetailStatus isLoading={isLoading} isError={isError} retry={() => void retry()} />
    </>
  );
}
