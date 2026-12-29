import { Platform } from 'react-native';

/**
 * The smallest tap target a control may have: 48dp on Android (Material's
 * minimum), 44pt on iOS (HIG) and in the browser app. Size the control's own box
 * with it instead of adding `hitSlop`, which stops at the parent's bounds and
 * which TalkBack does not see.
 */
export const MIN_TOUCH_TARGET = Platform.OS === 'android' ? 48 : 44;
