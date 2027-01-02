import type { SymbolViewProps } from 'expo-symbols';
import type { MaterialDesignIconsIconName } from '@react-native-vector-icons/material-design-icons';

export type IconMapping = {
  // SFSymbol union (from sf-symbols-typescript via expo-symbols) — every name is
  // validated at compile time, so a typo fails `vp run typecheck:mobile`.
  ios: Extract<SymbolViewProps['name'], string>;
  android: MaterialDesignIconsIconName;
  /**
   * Downward nudge applied to the SF Symbol, as a fraction of its point size, so
   * the glyph's *ink* lands on the centre line rather than its bounding box.
   *
   * A handful of SF Symbols reserve vertical space they never draw into, so
   * `.scaleAspectFit` centres a box whose ink sits high. Every consumer of such
   * a glyph is off by the same proportion, which is why the correction lives
   * here with the glyph instead of at one call site — a per-call-site nudge
   * drifts the moment another screen renders the same symbol.
   *
   * iOS-only: the MaterialCommunityIcons glyphs are already ink-centred.
   *
   * Expected to be a small positive fraction — `icon-map.test.ts` holds it to
   * `(0, 0.2]`, since anything larger means the glyph is wrong for the slot
   * rather than merely off-centre. Omitting the field and setting it to `0` both
   * mean "this glyph needs no correction"; `Icon` applies no transform for
   * either, so the default costs nothing.
   */
  iosOpticalCenterRatio?: number;
};

export const iconMap = {
  // Tab bar / iPad sidebar
  home: { ios: 'house', android: 'home-outline' },
  'home.fill': { ios: 'house.fill', android: 'home' },
  record: { ios: 'record.circle', android: 'record-circle-outline' },
  discover: { ios: 'bookmark', android: 'bookmark-multiple-outline' },
  boards: { ios: 'square.grid.2x2', android: 'view-dashboard' },
  'boards.fill': { ios: 'square.grid.2x2.fill', android: 'view-dashboard' },
  search: { ios: 'magnifyingglass', android: 'magnify' },
  queue: { ios: 'list.bullet', android: 'playlist-play' },
  // Apple Music's own "Play Next" and "Play Last" glyphs.
  'queue.next': { ios: 'text.insert', android: 'playlist-play' },
  'queue.last': { ios: 'text.append', android: 'playlist-plus' },
  profile: { ios: 'person.crop.circle', android: 'account-circle-outline' },
  'profile.fill': { ios: 'person.crop.circle.fill', android: 'account-circle' },
  more: { ios: 'ellipsis', android: 'dots-horizontal' },
  accessibility: { ios: 'accessibility', android: 'human' },
  settings: { ios: 'gearshape', android: 'cog-outline' },
  'settings.fill': { ios: 'gearshape.fill', android: 'cog' },
  server: { ios: 'server.rack', android: 'server-network' },
  logout: { ios: 'rectangle.portrait.and.arrow.right', android: 'logout' },

  // Navigation
  'chevron.right': { ios: 'chevron.forward', android: 'chevron-right' },
  'chevron.left': { ios: 'chevron.backward', android: 'chevron-left' },
  // The wall button's swipe to drive, as a board sheet row (#7113).
  'chevron.left.2': { ios: 'chevron.backward.2', android: 'chevron-double-left' },
  'chevron.down': { ios: 'chevron.down', android: 'chevron-down' },
  'chevron.up': { ios: 'chevron.up', android: 'chevron-up' },
  // A pop-up button's indicator (the Profile scope menu).
  'chevron.up.down': { ios: 'chevron.up.chevron.down', android: 'unfold-more-horizontal' },
  'tray.arrow.down': { ios: 'tray.and.arrow.down', android: 'tray-arrow-down' },
  close: { ios: 'xmark', android: 'close' },
  // A search field's clear control: the system's filled circle glyph (no hand-drawn disc).
  'search.clear': { ios: 'xmark.circle.fill', android: 'close-circle' },
  back: { ios: 'chevron.backward', android: 'arrow-left' },

  // Actions
  favorite: { ios: 'heart', android: 'heart-outline' },
  'favorite.fill': { ios: 'heart.fill', android: 'heart' },
  add: { ios: 'plus.circle', android: 'plus-circle-outline' },
  'add.fill': { ios: 'plus.circle.fill', android: 'plus-circle' },
  share: { ios: 'square.and.arrow.up', android: 'share-variant-outline' },
  // The player's "View options": what shows below the board. Not the eye, which
  // already means Preview in the same menu, and not a gear, which reads as Settings.
  'view.options': { ios: 'slider.horizontal.3', android: 'tune-variant' },
  comment: { ios: 'bubble.left', android: 'comment-outline' },
  'comment.fill': { ios: 'bubble.left.fill', android: 'comment' },
  // The "someone liked this" cue on notification rows — a thumbs-up, matching
  // web's ThumbUpOutlined for vote_on_tick / vote_on_comment.
  'hand.thumbsup': { ios: 'hand.thumbsup', android: 'thumb-up-outline' },
  // The "oppose" half of the moderation feed's vote pair. Only paired with
  // `hand.thumbsup`, never on its own — a lone thumbs-down reads as a verdict.
  'hand.thumbsdown': { ios: 'hand.thumbsdown', android: 'thumb-down-outline' },
  'more.actions': { ios: 'ellipsis.circle', android: 'dots-horizontal-circle-outline' },
  'more.actions.fill': { ios: 'ellipsis.circle.fill', android: 'dots-horizontal-circle' },
  // Vertical kebab. Android has a native vertical glyph; SF Symbols has no vertical
  // ellipsis, so iOS reuses the horizontal one and the call site rotates it 90°.
  'more.vertical': { ios: 'ellipsis', android: 'dots-vertical' },
  copy: { ios: 'doc.on.doc', android: 'content-copy' },
  print: { ios: 'printer', android: 'printer-outline' },
  'doc.text': { ios: 'doc.text', android: 'file-document-outline' },
  // The Profile's Logbook bar button. `text.book.closed` is in every iOS the app supports.
  logbook: { ios: 'text.book.closed', android: 'notebook-outline' },
  mail: { ios: 'envelope', android: 'email-outline' },
  paw: { ios: 'pawprint.fill', android: 'paw' },
  flag: { ios: 'flag', android: 'flag-outline' },
  // A comp holds the board (the wall button's comp state, gym comps #8916).
  trophy: { ios: 'trophy', android: 'trophy-outline' },
  link: { ios: 'link', android: 'link-variant' },
  scissors: { ios: 'scissors', android: 'content-cut' },
  crop: { ios: 'crop', android: 'crop' },
  github: { ios: 'chevron.left.forwardslash.chevron.right', android: 'github' },
  upload: { ios: 'arrow.up.to.line', android: 'upload-outline' },
  delete: { ios: 'trash', android: 'delete-outline' },
  'delete.fill': { ios: 'trash.fill', android: 'delete' },
  edit: { ios: 'pencil', android: 'pencil-outline' },
  pin: { ios: 'pin', android: 'pin-outline' },
  'pin.fill': { ios: 'pin.fill', android: 'pin' },
  // Climb later (#6002): the outline saves a climb, `saved.fill` says it is saved.
  save: { ios: 'bookmark', android: 'bookmark-outline' },
  // A playlist's save count on its cover stamp (Discover round 5).
  'saved.fill': { ios: 'bookmark.fill', android: 'bookmark' },
  transfer: { ios: 'arrow.left.arrow.right', android: 'swap-horizontal' },
  tag: { ios: 'tag', android: 'tag-outline' },
  // `checkmark` draws entirely above the baseline but reserves descender space
  // below it, so the box centres ~9% of its point size higher than the ink does.
  'check.small': { ios: 'checkmark', android: 'check', iosOpticalCenterRatio: 0.09 },
  // The iOS 26 top-bar confirm: a ✓ in a brand circle (SheetTopBar, the native
  // header). Same optical correction as `check.small`.
  confirm: { ios: 'checkmark', android: 'check', iosOpticalCenterRatio: 0.09 },
  flash: { ios: 'bolt', android: 'lightning-bolt-outline' },
  'flash.fill': { ios: 'bolt.fill', android: 'flash' },
  // What's New / changelog. Mirrors the More tab's native changelog glyph
  // (sparkles on iOS) so the same feature reads consistently across surfaces.
  changelog: { ios: 'sparkles', android: 'star-four-points' },
  'open.external': { ios: 'arrow.up.right.square', android: 'open-in-new' },
  tv: { ios: 'tv', android: 'television' },
  wifi: { ios: 'wifi', android: 'wifi' },

  // Climb/Board
  // Mirror a climb: Apple's flip-horizontal glyph (two triangles facing across an
  // axis), not circular arrows, which read as refresh. Filled while mirrored and
  // on the small mirrored-log badges, where the outline thins to ~1px at 12pt.
  mirror: { ios: 'arrow.left.and.right.righttriangle.left.righttriangle.right', android: 'reflect-horizontal' },
  'mirror.fill': {
    ios: 'arrow.left.and.right.righttriangle.left.righttriangle.right.fill',
    android: 'reflect-horizontal',
  },
  shuffle: { ios: 'shuffle', android: 'shuffle-variant' },
  lightbulb: { ios: 'lightbulb', android: 'lightbulb-on-outline' },
  'lightbulb.fill': { ios: 'lightbulb.fill', android: 'lightbulb-on' },
  'lightbulb.slash': { ios: 'lightbulb.slash', android: 'lightbulb-off' },
  angle: { ios: 'angle', android: 'angle-acute' },
  tick: { ios: 'checkmark.circle', android: 'check-circle-outline' },
  'tick.fill': { ios: 'checkmark.circle.fill', android: 'check-circle' },
  // Opens something at a size you can actually judge — the hint on a board
  // preview card that tapping it enlarges rather than re-picks.
  expand: { ios: 'arrow.up.left.and.arrow.down.right', android: 'arrow-expand' },
  'tick.outline': { ios: 'checkmark.circle', android: 'check-circle-outline' },
  // Ascent-status "attempted" marker (tried, didn't send). A circled X that
  // mirrors the circled check used for `send`, so the climb-row status glyphs
  // (bolt / check / x) read as one matched set.
  'ascent.attempt': { ios: 'xmark.circle', android: 'close-circle-outline' },
  // Ascent-status "nothing logged" for one direction of a mirror board's row,
  // drawn only once the other direction has a status. A circled dash, the same
  // matched set as the check and the X.
  'ascent.none': { ios: 'minus.circle', android: 'minus-circle-outline' },
  // Remove-one-frame in the create-climb route editor — a circled X, distinct
  // from the trash-can `delete` glyph the Clear-all-holds action already uses.
  // Stable stack glyphs distinguish routes from single-frame boulders.
  frames: { ios: 'rectangle.stack', android: 'card-multiple-outline' },
  'frame.remove': { ios: 'xmark.circle', android: 'close-circle-outline' },
  // Spray-wall LED step: hand a hold's LED back to automatic mapping. Not an
  // arrow, so it never reads as the Undo beside it.
  'led.automatic': { ios: 'wand.and.stars', android: 'auto-fix' },
  // Intrinsic climb-attribute glyphs shown after the name (web parity:
  // climb-card/climb-icons.tsx © benchmark + ⊘ no-match).
  'no.match': { ios: 'hand.raised.slash', android: 'hand-back-right-off-outline' },
  benchmark: { ios: 'rosette', android: 'seal-variant' },
  bluetooth: { ios: 'antenna.radiowaves.left.and.right', android: 'bluetooth' },
  'bluetooth.connected': { ios: 'antenna.radiowaves.left.and.right', android: 'bluetooth-connect' },
  'bluetooth.off': { ios: 'antenna.radiowaves.left.and.right.slash', android: 'bluetooth-off' },
  playlist: { ios: 'folder.badge.plus', android: 'folder-plus-outline' },
  send: { ios: 'paperplane', android: 'send-outline' },
  'send.fill': { ios: 'paperplane.fill', android: 'send' },

  // Create climb
  flame: { ios: 'flame', android: 'fire' },
  // The heatmap toggle while it is on.
  'flame.fill': { ios: 'flame.fill', android: 'fire' },
  lock: { ios: 'lock', android: 'lock-outline' },
  visibility: { ios: 'eye', android: 'eye-outline' },
  'visibility.off': { ios: 'eye.slash', android: 'eye-off-outline' },
  'play.circle': { ios: 'play.circle', android: 'play-circle-outline' },
  'square.and.arrow.up.on.square': { ios: 'square.and.arrow.up.on.square', android: 'tray-arrow-up' },
  eraser: { ios: 'eraser', android: 'eraser' },
  'hand.raised': { ios: 'hand.raised', android: 'hand-back-right-outline' },
  undo: { ios: 'arrow.uturn.backward', android: 'undo' },
  move: { ios: 'arrow.up.and.down.and.arrow.left.and.right', android: 'cursor-move' },
  redo: { ios: 'arrow.uturn.forward', android: 'redo' },

  // Status
  info: { ios: 'info.circle', android: 'information-outline' },
  // The spray editor's replay-the-hints button.
  help: { ios: 'questionmark.circle', android: 'help' },
  warning: { ios: 'exclamationmark.triangle', android: 'alert-outline' },
  error: { ios: 'exclamationmark.circle', android: 'alert-circle-outline' },
  success: { ios: 'checkmark.circle', android: 'check-circle-outline' },

  // Offline / downloads
  'offline.download': { ios: 'icloud.and.arrow.down', android: 'cloud-download-outline' },
  'offline.downloaded': { ios: 'checkmark.icloud.fill', android: 'cloud-check-variant' },
  'offline.pending': { ios: 'icloud', android: 'cloud-outline' },
  'offline.unavailable': { ios: 'wifi.slash', android: 'wifi-off' },
  // A task waiting for space on the phone.
  storage: { ios: 'internaldrive', android: 'harddisk' },
  // Distinct from offline.unavailable on purpose: a crossed-out wifi glyph
  // blames the climber's connection for a problem that is ours (issue #4862).
  'server.unreachable': { ios: 'icloud.slash', android: 'cloud-off-outline' },

  // Social
  person: { ios: 'person', android: 'account-outline' },
  'person.fill': { ios: 'person.fill', android: 'account' },
  'person.badge.plus': { ios: 'person.badge.plus', android: 'account-plus-outline' },
  // "You follow this board" on the board picker. Deliberately person-shaped
  // rather than another checkmark: `tick` (checkmark.circle.fill) already means
  // "active board" on the same 168pt thumb, and two checkmarks 82pt apart
  // meaning different things is unreadable.
  'person.check': { ios: 'person.crop.circle.badge.checkmark', android: 'account-check-outline' },
  // "You blocked Sam", and the climbers you blocked.
  blocked: { ios: 'nosign', android: 'cancel' },
  people: { ios: 'person.2', android: 'account-multiple-outline' },
  'people.fill': { ios: 'person.2.fill', android: 'account-multiple' },
  discord: { ios: 'bubble.left.and.bubble.right.fill', android: 'message-text' },
  notification: { ios: 'bell', android: 'bell-outline' },
  'notification.fill': { ios: 'bell.fill', android: 'bell' },

  // Queue / Playback
  history: { ios: 'clock.arrow.circlepath', android: 'history' },
  'checkmark.circle.fill': { ios: 'checkmark.circle.fill', android: 'check-circle' },
  circle: { ios: 'circle', android: 'circle-outline' },
  'play.fill': { ios: 'play.fill', android: 'play' },
  pause: { ios: 'pause', android: 'pause' },
  'pause.fill': { ios: 'pause.fill', android: 'pause' },
  'frame.back': { ios: 'backward.frame.fill', android: 'step-backward' },
  'frame.forward': { ios: 'forward.frame.fill', android: 'step-forward' },
  'sound.on': { ios: 'speaker.wave.2.fill', android: 'volume-high' },
  'sound.off': { ios: 'speaker.slash.fill', android: 'volume-off' },
  'minus.circle': { ios: 'minus.circle', android: 'minus-circle-outline' },
  'stop.fill': { ios: 'stop.fill', android: 'stop' },
  'end.session': { ios: 'stop.circle', android: 'stop-circle-outline' },
  // Dropping out of a session without ending it — deliberately a door-out
  // glyph, not a stop sign, so it never reads as the destructive action.
  'leave.session': { ios: 'rectangle.portrait.and.arrow.right', android: 'exit-to-app' },
  'skip.previous': { ios: 'backward.end', android: 'skip-previous' },
  'skip.next': { ios: 'forward.end', android: 'skip-next' },
  // The iPad MiniPlayer's transport, drawn filled as Music's is.
  'skip.previous.fill': { ios: 'backward.end.fill', android: 'skip-previous' },
  'skip.next.fill': { ios: 'forward.end.fill', android: 'skip-next' },
  'drag.handle': { ios: 'line.3.horizontal', android: 'drag-horizontal-variant' },
  // Move a row one place up or down a list the climber orders.
  'arrow.up': { ios: 'arrow.up', android: 'arrow-up' },
  'arrow.down': { ios: 'arrow.down', android: 'arrow-down' },

  // Math
  minus: { ios: 'minus', android: 'minus' },
  plus: { ios: 'plus', android: 'plus' },

  // Data
  'chart.bar': { ios: 'chart.bar', android: 'chart-bar' },
  repeat: { ios: 'repeat', android: 'repeat' },
  'arrow.right': { ios: 'arrow.right', android: 'arrow-right' },
  'arrow.left': { ios: 'arrow.left', android: 'arrow-left' },
  'checkmark.seal.fill': { ios: 'checkmark.seal.fill', android: 'check-decagram' },

  // Misc
  // A gym / climbing venue — the glyph on a "you now manage this gym" row.
  gym: { ios: 'building.2', android: 'office-building' },
  // The community moderation feed: vote on reported climbs and grade changes.
  moderation: { ios: 'checkmark.shield', android: 'shield-check-outline' },
  star: { ios: 'star', android: 'star-outline' },
  'star.fill': { ios: 'star.fill', android: 'star' },
  crown: { ios: 'crown', android: 'crown-outline' },
  'crown.fill': { ios: 'crown.fill', android: 'crown' },
  location: { ios: 'location', android: 'map-marker-outline' },
  'location.fill': { ios: 'location.fill', android: 'map-marker' },
  'location.slash': { ios: 'location.slash', android: 'map-marker-off-outline' },
  calendar: { ios: 'calendar', android: 'calendar-outline' },
  clock: { ios: 'clock', android: 'clock-outline' },
  filter: { ios: 'line.3.horizontal.decrease', android: 'filter-variant' },
  sort: { ios: 'arrow.up.arrow.down', android: 'sort-variant' },
  refresh: { ios: 'arrow.clockwise', android: 'refresh' },
  'crop.free': { ios: 'viewfinder', android: 'crop-free' },
  // The spray editor's iPad tool rail: the resting pick-and-switch tool, the
  // Pencil only toggle, and fit-the-wall (the zoom reset).
  'hand.tap': { ios: 'hand.tap', android: 'gesture-tap' },
  'pencil.tip': { ios: 'pencil.tip', android: 'draw-pen' },
  'fit.screen': { ios: 'arrow.down.right.and.arrow.up.left', android: 'arrow-collapse' },
  // The spray editor's Trace and Refine modes: redraw a hold's outline in one
  // loop, or brush it bigger and smaller.
  lasso: { ios: 'lasso', android: 'lasso' },
  paintbrush: { ios: 'paintbrush.pointed', android: 'brush' },
  // The two ways to outline a missed hold, on the Apple Pencil squeeze palette.
  'shape.draw': { ios: 'scribble', android: 'gesture' },
  'shape.corners': { ios: 'pentagon', android: 'vector-polygon' },
  photo: { ios: 'photo', android: 'image-outline' },
  camera: { ios: 'camera', android: 'camera-outline' },
  video: { ios: 'video', android: 'video-outline' },
  'video.fill': { ios: 'video.fill', android: 'video' },
  // The video editor's tabs, and turning a sticker one step.
  sticker: { ios: 'face.smiling', android: 'emoticon-outline' },
  letters: { ios: 'textformat', android: 'format-letter-case' },
  aspect: { ios: 'aspectratio', android: 'aspect-ratio' },
  'turn.left': { ios: 'rotate.left', android: 'rotate-left' },
  'turn.right': { ios: 'rotate.right', android: 'rotate-right' },
  // Two videos side by side.
  compare: { ios: 'rectangle.split.2x1', android: 'compare' },
  // One video over the other.
  ghost: { ios: 'square.on.square.dashed', android: 'layers-outline' },
  instagram: { ios: 'camera.fill', android: 'instagram' },
  // MaterialCommunityIcons has no standalone tiktok glyph — `play-box` is the
  // closest neutral "short-form video clip" cue and matches our visual
  // placement (small badge on a video thumbnail).
  tiktok: { ios: 'play.rectangle.fill', android: 'play-box' },

  // Dev tools
  branch: { ios: 'arrow.triangle.branch', android: 'source-branch' },
} as const satisfies Record<string, IconMapping>;

export type IconName = keyof typeof iconMap;
