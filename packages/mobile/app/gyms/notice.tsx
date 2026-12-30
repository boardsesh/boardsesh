import { useLocalSearchParams } from 'expo-router';
import { GymNoticeComposerScreen } from '../../src/components/gym-notice/GymNoticeComposerScreen';

/** Where a gym's staff write a notice to their climbers. `gymUuid` names the gym. */
export default function GymNoticeRoute() {
  const { gymUuid } = useLocalSearchParams<{ gymUuid?: string }>();
  return <GymNoticeComposerScreen gymUuid={gymUuid ?? ''} />;
}
