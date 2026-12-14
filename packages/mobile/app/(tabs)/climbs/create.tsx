import { useEffect, useRef } from 'react';
import { useLocalSearchParams, useNavigation, useRouter } from 'expo-router';

/**
 * The old New climb path. The editor is a root-stack route now (`/create-climb`),
 * so a deep link, a bookmark or an older caller that still names this path lands
 * there with the same params.
 *
 * Not a `<Redirect>`: that REPLACES, and `/create-climb` lives on the root
 * stack, so the replace swapped the whole tab navigator out for the editor.
 * Closing the editor then had nothing beneath it and the tabs mounted again
 * from scratch. Instead this placeholder leaves the Climbs stack (back to the
 * screen under it, or the Climbs list when a deep link opened it alone) and the
 * editor is pushed above the tabs, exactly as an in-app New climb opens it.
 */
export default function CreateClimbRedirect() {
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const router = useRouter();
  const navigation = useNavigation();
  const forwardedRef = useRef(false);

  useEffect(() => {
    if (forwardedRef.current) {
      return;
    }
    forwardedRef.current = true;
    if ((navigation.getState()?.index ?? 0) > 0) {
      navigation.goBack();
    } else {
      router.replace('/(tabs)/climbs');
    }
    router.push({ pathname: '/create-climb', params });
  }, [navigation, router, params]);

  return null;
}
