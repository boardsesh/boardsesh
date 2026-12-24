import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCreateClimbPresentation } from '../create-climb/use-create-climb-presentation';

/** The room above the bar. On an iPad posting is a card, like New climb, and a card starts below the status bar. */
export function usePageTop(): number {
  const { top } = useSafeAreaInsets();
  const isCard = useCreateClimbPresentation() === 'card' && Platform.OS === 'ios';
  return isCard ? 0 : top;
}
