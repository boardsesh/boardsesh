// The Android AppMenu's Material XML vectors, bundled as assets (metro.config.js
// adds `xml` to resolver.assetExts). White-filled so a Compose `Icon` `tint`
// recolours them. Its own module so a test can stand the asset in.

/** The M3 overflow icon (`more_vert`). */
export const MORE_VERT_ICON = require('../../assets/material-icons/more-vert.xml');

/** The M3 add icon (`add`), for a + that opens a menu of new things. */
export const ADD_ICON = require('../../assets/material-icons/add.xml');

/** The M3 share icon (`share`), for a menu of places to share to. */
export const SHARE_ICON = require('../../assets/material-icons/share.xml');
