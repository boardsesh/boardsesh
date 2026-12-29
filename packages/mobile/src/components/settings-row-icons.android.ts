import type { ImageSourcePropType } from 'react-native';
import type { MoreIconName, MoreRowAction } from './MoreForm.types';

// Semantic icon → Material XML vector drawable. The `.xml` files are bundled as
// ASSETS (metro.config.js adds `xml` to resolver.assetExts), so `require()` gives
// the Compose `Icon` a vector-drawable source it tints itself. White-filled
// (#FFFFFFFF) so the `tint` recolours them; a missing `icon` renders no leading slot.
export const MORE_ICON_SOURCE: Record<MoreIconName, ImageSourcePropType> = {
  // Material's gavel — the nearest "the community decides this" glyph the set
  // ships. iOS uses a checkmark shield.
  // The integrations page links outside accounts, so Material's chain link —
  // the same glyph iOS draws (`link`).
  integrations: require('../../assets/material-icons/link.xml'),
  // Material's `watch` (outlined), for the Garmin pairing row.
  // Sliders — a tuning glyph for the render + accessibility knobs, not the
  // wheelchair accessibility drawable the row used to be.
  boardLook: require('../../assets/material-icons/tune.xml'),
  // The Board look screen's own Accessibility leaf — hold colours, marker
  // shapes and role glyphs. The wheelchair drawable the old top-level
  // Accessibility row used, back where it means something.
  accessibility: require('../../assets/material-icons/accessibility.xml'),
  storage: require('../../assets/material-icons/storage.xml'),
  translate: require('../../assets/material-icons/translate.xml'),
  devServers: require('../../assets/material-icons/devServers.xml'),
  otaChannel: require('../../assets/material-icons/otaChannel.xml'),
  featureFlags: require('../../assets/material-icons/featureFlags.xml'),
  branchSwitcher: require('../../assets/material-icons/branchSwitcher.xml'),
  editProfile: require('../../assets/material-icons/editProfile.xml'),
  privacy: require('../../assets/material-icons/privacy.xml'),
  // The rest are Material Icons Outlined (24dp), matching the glyphs iOS draws:
  // account_circle, settings, format_list_bulleted, science, build, ios_share
  // and description.
  account: require('../../assets/material-icons/account.xml'),
  general: require('../../assets/material-icons/general.xml'),
  climbs: require('../../assets/material-icons/climbs.xml'),
  // Material Symbols' outlined home, the Home tab's glyph.
  home: require('../../assets/material-icons/home.xml'),
  // Material Symbols' outlined bookmark, the Discover tab's glyph.
  discover: require('../../assets/material-icons/discover.xml'),
  // Material Symbols' outlined timer.
  timers: require('../../assets/material-icons/timers.xml'),
  // Material Icons Outlined videocam.
  videos: require('../../assets/material-icons/videos.xml'),
  activity: require('../../assets/material-icons/activity.xml'),
  earlyAccess: require('../../assets/material-icons/earlyAccess.xml'),
  developer: require('../../assets/material-icons/developer.xml'),
  export: require('../../assets/material-icons/export.xml'),
  policy: require('../../assets/material-icons/policy.xml'),
};

// Material's arrow_upward / arrow_downward, for a row's move buttons.
export const ROW_ACTION_ICON_SOURCE: Record<MoreRowAction['icon'], ImageSourcePropType> = {
  moveUp: require('../../assets/material-icons/arrow-upward.xml'),
  moveDown: require('../../assets/material-icons/arrow-downward.xml'),
};

// Material's open_in_new, in place of the chevron on a row that leaves the app.
export const OPEN_EXTERNAL_ICON_SOURCE: ImageSourcePropType = require('../../assets/material-icons/open-external.xml');
