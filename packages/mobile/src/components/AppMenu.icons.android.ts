// The Android AppMenu's Material XML vectors, bundled as assets (metro.config.js
// adds `xml` to resolver.assetExts). White-filled so a Compose `Icon` `tint`
// recolours them. Its own module so a test can stand the asset in.

import type { ImageSourcePropType } from 'react-native';

/** The M3 overflow icon (`more_vert`). */
export const MORE_VERT_ICON = require('../../assets/material-icons/more-vert.xml');

/** The M3 add icon (`add`), for a + that opens a menu of new things. */
export const ADD_ICON = require('../../assets/material-icons/add.xml');

/** The M3 share icon (`share`), for a menu of places to share to. */
export const SHARE_ICON = require('../../assets/material-icons/share.xml');

/**
 * A menu row's leading icon, by the SF Symbol its action names (`systemIcon`),
 * so each menu names its icon once for both platforms. The glyphs are Material
 * Design Icons (Apache 2.0), the set `icon-map.ts` draws everywhere else on
 * Android, outlined where the set has an outline. A symbol with no entry draws no
 * icon; `menu-row-icons.test.ts` fails for one a menu uses.
 */
export const MENU_ROW_ICONS: Readonly<Partial<Record<string, ImageSourcePropType>>> = {
  'arrow.clockwise': require('../../assets/menu-icons/refresh.xml'),
  'arrow.down': require('../../assets/menu-icons/arrow-down.xml'),
  'arrow.left.and.right.righttriangle.left.righttriangle.right': require('../../assets/menu-icons/reflect-horizontal.xml'),
  'arrow.left.and.right.righttriangle.left.righttriangle.right.fill': require('../../assets/menu-icons/reflect-horizontal.xml'),
  'arrow.left.arrow.right': require('../../assets/menu-icons/swap-horizontal.xml'),
  'arrow.triangle.2.circlepath': require('../../assets/menu-icons/sync.xml'),
  'arrow.triangle.branch': require('../../assets/menu-icons/source-branch.xml'),
  'arrow.up': require('../../assets/menu-icons/arrow-up.xml'),
  'arrow.up.left.and.arrow.down.right': require('../../assets/menu-icons/arrow-expand.xml'),
  'arrow.up.right.square': require('../../assets/menu-icons/open-in-new.xml'),
  'arrow.uturn.backward': require('../../assets/menu-icons/undo.xml'),
  angle: require('../../assets/menu-icons/angle-acute.xml'),
  bookmark: require('../../assets/menu-icons/bookmark-outline.xml'),
  'bookmark.fill': require('../../assets/menu-icons/bookmark.xml'),
  book: require('../../assets/menu-icons/book-open-variant-outline.xml'),
  'bubble.left': require('../../assets/menu-icons/comment-outline.xml'),
  'building.2': require('../../assets/menu-icons/office-building-outline.xml'),
  camera: require('../../assets/menu-icons/camera-outline.xml'),
  checkmark: require('../../assets/menu-icons/check.xml'),
  'checkmark.circle': require('../../assets/menu-icons/check-circle-outline.xml'),
  'clock.arrow.circlepath': require('../../assets/menu-icons/history.xml'),
  crop: require('../../assets/menu-icons/crop.xml'),
  'doc.text': require('../../assets/menu-icons/file-document-outline.xml'),
  'ellipsis.circle': require('../../assets/menu-icons/dots-horizontal-circle-outline.xml'),
  'exclamationmark.bubble': require('../../assets/menu-icons/message-alert-outline.xml'),
  'exclamationmark.triangle': require('../../assets/menu-icons/alert-outline.xml'),
  eye: require('../../assets/menu-icons/eye-outline.xml'),
  'eye.slash': require('../../assets/menu-icons/eye-off-outline.xml'),
  'figure.climbing': require('../../assets/menu-icons/carabiner.xml'),
  film: require('../../assets/menu-icons/filmstrip.xml'),
  'film.stack': require('../../assets/menu-icons/filmstrip-box-multiple.xml'),
  flag: require('../../assets/menu-icons/flag-outline.xml'),
  'flag.fill': require('../../assets/menu-icons/flag.xml'),
  'folder.badge.plus': require('../../assets/menu-icons/folder-plus-outline.xml'),
  gearshape: require('../../assets/menu-icons/cog-outline.xml'),
  heart: require('../../assets/menu-icons/heart-outline.xml'),
  'heart.fill': require('../../assets/menu-icons/heart.xml'),
  icloud: require('../../assets/menu-icons/cloud-outline.xml'),
  'icloud.and.arrow.down': require('../../assets/menu-icons/cloud-download-outline.xml'),
  'info.circle': require('../../assets/menu-icons/information-outline.xml'),
  lightbulb: require('../../assets/menu-icons/lightbulb-on-outline.xml'),
  link: require('../../assets/menu-icons/link-variant.xml'),
  'list.bullet': require('../../assets/menu-icons/format-list-bulleted.xml'),
  magnifyingglass: require('../../assets/menu-icons/magnify.xml'),
  map: require('../../assets/menu-icons/map-outline.xml'),
  'mappin.slash': require('../../assets/menu-icons/map-marker-off-outline.xml'),
  'minus.bubble': require('../../assets/menu-icons/comment-remove-outline.xml'),
  'minus.circle': require('../../assets/menu-icons/minus-circle-outline.xml'),
  nosign: require('../../assets/menu-icons/cancel.xml'),
  pencil: require('../../assets/menu-icons/pencil-outline.xml'),
  'person.badge.minus': require('../../assets/menu-icons/account-minus-outline.xml'),
  'person.badge.plus': require('../../assets/menu-icons/account-plus-outline.xml'),
  'person.crop.circle': require('../../assets/menu-icons/account-circle-outline.xml'),
  'person.crop.circle.badge.checkmark': require('../../assets/menu-icons/account-check-outline.xml'),
  'person.crop.rectangle': require('../../assets/menu-icons/card-account-details-outline.xml'),
  'photo.on.rectangle': require('../../assets/menu-icons/image-multiple-outline.xml'),
  pin: require('../../assets/menu-icons/pin-outline.xml'),
  'pin.slash': require('../../assets/menu-icons/pin-off-outline.xml'),
  plus: require('../../assets/menu-icons/plus.xml'),
  'rectangle.badge.minus': require('../../assets/menu-icons/image-remove-outline.xml'),
  'rectangle.split.2x1': require('../../assets/menu-icons/compare.xml'),
  'rectangle.stack': require('../../assets/menu-icons/card-multiple-outline.xml'),
  scissors: require('../../assets/menu-icons/content-cut.xml'),
  'slider.horizontal.3': require('../../assets/menu-icons/tune-variant.xml'),
  'square.and.arrow.down': require('../../assets/menu-icons/tray-arrow-down.xml'),
  'square.and.arrow.up': require('../../assets/menu-icons/share-variant-outline.xml'),
  'square.and.arrow.up.on.square': require('../../assets/menu-icons/tray-arrow-up.xml'),
  'square.and.pencil': require('../../assets/menu-icons/square-edit-outline.xml'),
  'square.grid.3x3': require('../../assets/menu-icons/grid.xml'),
  'square.split.2x1': require('../../assets/menu-icons/compare.xml'),
  'square.stack': require('../../assets/menu-icons/layers-outline.xml'),
  star: require('../../assets/menu-icons/star-outline.xml'),
  'star.slash': require('../../assets/menu-icons/star-off-outline.xml'),
  stop: require('../../assets/menu-icons/stop-circle-outline.xml'),
  'text.append': require('../../assets/menu-icons/playlist-plus.xml'),
  'text.book.closed': require('../../assets/menu-icons/notebook-outline.xml'),
  'text.insert': require('../../assets/menu-icons/playlist-play.xml'),
  trash: require('../../assets/menu-icons/delete-outline.xml'),
  video: require('../../assets/menu-icons/video-outline.xml'),
  'xmark.circle': require('../../assets/menu-icons/close-circle-outline.xml'),
  'xmark.icloud': require('../../assets/menu-icons/cloud-off-outline.xml'),
};
