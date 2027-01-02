import { useEffect, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { HEADER_SETTLE_MS } from '../../components/chrome/use-settled-header-value';

/**
 * When a story may show its sheet: once its page has slid in, and until the next story covers it. Each story link
 * puts a page over the last one, and iOS drops a sheet that opens while the last story's sheet or the page still moves.
 */
export function useStorySheetVisible(): boolean {
  const isFocused = useIsFocused();
  const [isSettled, setIsSettled] = useState(false);
  useEffect(() => {
    if (!isFocused) {
      return undefined;
    }
    const timer = setTimeout(() => setIsSettled(true), HEADER_SETTLE_MS);
    return () => {
      clearTimeout(timer);
      setIsSettled(false);
    };
  }, [isFocused]);
  return isFocused && isSettled;
}
