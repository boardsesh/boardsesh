import { Platform } from 'react-native';
import type { LinkState } from './types';

export type CloudVideo = { id: string; link?: LinkState; isKept?: boolean };

/** Only a video in Photos on an iPhone can be there without its file. */
export const canBeInCloud = ({ link, isKept }: CloudVideo) => link === 'here' && !isKept && Platform.OS === 'ios';
