import { router } from 'expo-router';

/** Opens a comparison saved on this phone, on lining up its first move when asked to. */
export const openCompare = (id: string, lineUp: boolean) =>
  router.push({ pathname: '/compare', params: lineUp ? { id, lineUp: '1' } : { id } });
