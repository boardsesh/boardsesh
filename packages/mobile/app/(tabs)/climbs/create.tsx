import { Redirect, useLocalSearchParams } from 'expo-router';

/**
 * The old New climb path. The editor is a root-stack route now (`/create-climb`),
 * so a deep link, a bookmark or an older caller that still names this path lands
 * there with the same params.
 */
export default function CreateClimbRedirect() {
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  return <Redirect href={{ pathname: '/create-climb', params }} />;
}
