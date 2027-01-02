import { ReviewWallCache } from '../../lib/attempts/match-wall-cache';
import { ArchiveRuntime } from '../../lib/attempts/ArchiveRuntime';
import { ImportPipelineRuntime } from '../../lib/attempts/import-pipeline/ImportPipelineRuntime';
import { ArrivalRuntime } from '../../lib/gym-arrival/ArrivalRuntime';
import { KeepScanRunning } from '../attempts/KeepScanRunning';
import { CompRuntime } from '../comp-console/CompRuntime';
import { IntegrationSessionSync } from '../integrations/IntegrationSessionSync';
import { DriveModeWatcher } from '../play-drawer/DriveModeWatcher';
import { LongTaskAdapters } from '../../lib/long-tasks/LongTaskAdapters';
import { BackgroundPolicy } from '../../lib/long-tasks/background/BackgroundPolicy';
import { KeepTasksAwake } from '../../lib/long-tasks/keep-awake/KeepTasksAwake';
import { EndedTaskNotices } from '../../lib/long-tasks/notices/EndedTaskNotices';
import { LongTasksRuntime } from '../../lib/long-tasks/LongTasksRuntime';
import { CrewHolderSuspicionSync } from '../../providers/crew-holder-suspicion';
import { VideoPostRuntime } from '../video-post/VideoPostRuntime';
import { VideoWatchRuntime } from '../video-player/VideoWatchRuntime';
import { LastPickWatcher } from './LastPickWatcher';
import { RestTimerRuntime } from './RestTimerRuntime';
import { WorkoutRunSessionSync } from './WorkoutRunSessionSync';

/**
 * The app root's headless runtimes that need QueueProvider and the Bluetooth
 * provider above them. Each renders nothing; they are listed here so the root
 * layout mounts them in one line.
 */
export function QueueRuntimes() {
  return (
    <>
      {/* Whose long tasks may show. First, so the engines below find their account in place. */}
      <LongTasksRuntime />
      {/* Video posts, the check of how videos end and jobs on the server, told to that registry. */}
      <LongTaskAdapters />
      {/* Keeps the app running for them, with one card. After them: it goes by what they tell. */}
      <BackgroundPolicy />
      {/* Keeps the screen on for those that stop when the phone locks. */}
      <KeepTasksAwake />
      {/* Tells a climber who is away how the others ended. */}
      <EndedTaskNotices />
      {/* Rest timer runtime (#5378): mounts its queue/session subscriptions only
          once the flag is on AND a climber has armed the timer. Sits inside
          QueueProvider so it can advance the queue. */}
      <RestTimerRuntime />
      {/* Workout stages (#5379): follows the session and drops the stage map
          when that session ends. */}
      <WorkoutRunSessionSync />
      <IntegrationSessionSync />
      {/* A crewmate's hold presence hasn't confirmed yet (#7017): asks the feed
          to confirm it, and lets it go in 10 s. */}
      <CrewHolderSuspicionSync />
      {/* Driving the wall (#7113): ends the drive when the link drops, the
          session or board changes, or on sign-out. */}
      <DriveModeWatcher />
      {/* The climber's last pick (owner decision A): ends it when the queue's
          current, the board or the account changes. */}
      <LastPickWatcher />
      {/* Gym comps (#8916): the score outbox and the lighting follower. */}
      <CompRuntime />
      {/* Climb videos (#9072): keeps uploads going with their screen closed.
          Needs neither provider, but it belongs to no screen either. */}
      <VideoPostRuntime />
      {/* Climb videos (#9148): sends which ones they watched. */}
      <VideoWatchRuntime />
      <ArchiveRuntime />
      {/* Video imports as one pipeline (#9565). */}
      <ImportPipelineRuntime />
      {/* Keep user-started checks running on supported phones, even when locked. */}
      <KeepScanRunning />
      <ReviewWallCache />
      {/* Listens for boards on app open: finds a climber at another gym. */}
      <ArrivalRuntime />
    </>
  );
}
