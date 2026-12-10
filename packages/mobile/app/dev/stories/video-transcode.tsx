import { Redirect } from 'expo-router';
import { loadVideoTranscodeSpike } from '../../../src/dev/stories/load';

export default function VideoTranscodeRoute() {
  const Spike = loadVideoTranscodeSpike();
  return Spike ? <Spike /> : <Redirect href="/" />;
}
