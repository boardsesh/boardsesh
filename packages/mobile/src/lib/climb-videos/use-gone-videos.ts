import { useSyncExternalStore } from 'react';
import { goneVideos } from './gone-videos';

export const useGoneVideos = () => useSyncExternalStore(goneVideos.subscribe, goneVideos.get, goneVideos.get);
