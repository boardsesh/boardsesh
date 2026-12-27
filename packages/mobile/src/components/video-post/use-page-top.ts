import { createContext, useContext } from 'react';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCreateClimbPresentation } from '../create-climb/use-create-climb-presentation';

/** True in the player, which is a whole screen on an iPad as well. */
export const WholeScreenContext = createContext(false);

/** The room above the bar. On an iPad posting is a card, like New climb, and a card starts below the status bar. */
export function usePageTop(): number {
  const { top } = useSafeAreaInsets();
  const isWholeScreen = useContext(WholeScreenContext);
  const presentation = useCreateClimbPresentation();
  const isCard = !isWholeScreen && presentation === 'card' && Platform.OS === 'ios';
  return isCard ? 0 : top;
}
