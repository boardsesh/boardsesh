# Velvet Send components

The component catalogue in full: props, spacing numbers and accessibility rules. It moved here, verbatim, from [ai-design-guidelines.md](ai-design-guidelines.md), which keeps the one-line catalogue. Components live in `packages/mobile/src/components/`; each has a story (`dev/stories/<id>`) showing its states. Reach for these before hand-rolling a heading, a row, a pill or a placard.

## `ShelfHeader`

**`ShelfHeader`** `{ title, caption?, captionAction?: { onPress, accessibilityLabel? }, action?: { label, onPress, accessibilityLabel? }, trailing?, testID? }`:
the heading of a shelf of content (Home's sections, Discover's shelves, the picker's groups). Title 2
emphasized: 22/700 on Liquid Glass and 22/500 on Material (M3 title large in medium; M3 keeps heavy
weights for display roles). That outranks a card's 15pt title and sits under a hero's 28pt title 1, so
the ladder reads 34 > 28 > 22 > 15. A VoiceOver heading, at the 16pt gutter with no minimum height; "See
all" is accent text (with a chevron on Liquid Glass) that reaches its tap target through its own padded box. The title
wraps rather than truncates, and keeps at least 70% of the row: at large text sizes the action wraps
under it instead. **`ShelfSection`** takes the same props plus `children` and owns the spacing: 8pt
from the header to the content, 28pt to the next shelf. `captionAction` makes the caption a link to the page it names (Climbs' "Chosen by the {gym} team."): a
wrapping `TextAction` with the `link` role whose target leans `up` into the title row, so the caption keeps its line
and never reaches the shelf's cards. With an `action` or a `trailing` node (Climbs' ✕) the link keeps 52pt clear of the
trailing edge, because the caption is drawn after the title row and would otherwise take the lower part of their taps.

## `TextAction`

**`TextAction`** `{ label, onPress, accessibilityLabel?, chevron?, reach?: 'even' | 'up' | 'down', testID? }`:
a borderless accent text button that adds no height to its row; padding handed back by a negative margin
brings its target to 44pt on Liquid Glass and 48dp on Material (not `hitSlop`: on Fabric a parent
hit-tests its children only inside its own bounds, unless their layout overflows it). ShelfHeader's
action, and the Retry after a quiet `EmptyState`. `reach` says where the extra height goes: `even`
(the default) splits it, `up` and `down` reach only 4pt toward the other side. Stack two actions and
lean them apart, or the lower target is drawn over the upper one and takes its taps: ShelfHeader's
action leans `up`, an action leading a shelf's content leans `down` (4 + 4 fits the 8pt gap, even
with the header's action wrapped under its title), and an action closing a shelf leans `up`, away
from the next header's.

## `CardActionRow`

**`CardActionRow`** `{ primary, secondary?, leading?, leadingKey?, align?, style?, testID? }`: a card's own buttons, at its
trailing edge, where the thumb rests. `primary` and `secondary` take every `Button` prop except
`style`, because the row owns the layout. The primary goes last and a quieter action ("Not now",
"Lighting settings") sits just before it, 8pt apart. Trailing is logical: the row is `flex-end` in
its own direction, so a right-to-left layout puts the buttons on the left, and no style names a
side. The row has no outer margin; the card keeps its own spacing above it, and `style` is for that
margin only.

`align="start"` is for a button on its own **under** a card, such as **Choose sends to post** under a session's
videos: it lines up with the card's leading edge and follows the same wrap rule. A button inside a card
stays at the trailing edge.

`align="fill"` stacks the buttons at the card's full width at every text size, the primary on top. It is
for Home's "Find your board" card only (`HomeBoardPromptCard`), where one large button is the point of the
card. Every other card keeps the trailing edge.

**The wrap rule.** The buttons stack, each the card's full width with 8pt between them:

- from font scale 1.3, whatever the labels (iOS xxxLarge and every accessibility size; the same
  step the climb list wraps names at), or
- when the two labels, measured side by side in the row, are wider than the card (a long German
  label on a phone).

Stacked, the primary goes on top. HIG Alerts puts the default button "on the trailing side of a row
or at the top of a stack", and Material's stacked dialog buttons put the confirming action above
the dismissive one. The row measures again when a label, size, icon or the text size changes, so a
wider card (landscape, iPad) puts the buttons back side by side.

**A line beside the buttons.** `leading` (with `leadingKey`, its text, so a new line is measured
again) hands the row the card's last line of copy. Below font scale 1.3, when that line on one line
and the buttons fit the card's width with 12pt between them, the line sits leading on the buttons'
row and the card is no taller than its text (the year recap card on Home and the Profile,
`ProfileInviteCard`). Otherwise the line goes above the buttons, 12pt apart, and they follow the wrap
rule. With a leading line, small buttons' tap targets hang over the room around their row instead
of growing the card: 8pt each way on iOS, where a 44pt frame surrounds a capsule about 26pt tall,
and 4dp on Android, where Compose's 48dp target surrounds a 40dp button. Stacked at a large text
size they keep the full target. A card with a ✕ in the corner keeps the row below the ✕.

**Accessibility.** Each button keeps its own label, role and target. iOS floors every `Button` at
44pt and Compose reserves a 48dp target; in the browser the row raises the 40px Material button to
44 (a caller's `minHeight` wins). Reading order follows the drawing: the quieter action then the
primary in the row, the primary first in a stack.

**Scope.** A card's own call to action only. It is not for a form's submit button, a sheet's
actions (Cancel leading, primary trailing, in the top bar), a list row's accessory or chevron, a
card's corner ✕, or a whole-card tap with a chevron. An `EmptyState` placard keeps its buttons
centred under its centred text. `card-actions-use-row.test.ts` fails when a file named for a card,
banner, prompt, nudge or tip renders a `Button` itself; its allowlist only shrinks.

## `InsetGroupedList`

**`InsetGroupedList`** `{ children, separatorInset?: 'regular' | 'compact' | 'gutter', testID? }`: the
inset-grouped `Card`. Rows run to its edges and own the 16pt gutter; it draws a hairline between
rows, inset to where their text starts, and clips them to its corners. A row that isn't an `ArtRow`
builds from `insetGroupedRowStyles` (`row`, a 44pt `leading` column, `text`).

## `InsetGroupedCell`

**`InsetGroupedCell`** `{ position: 'first' | 'middle' | 'last' | 'only', separatorInset?, children }`:
one row's slice of an inset-grouped card, for a `FlashList` that would lose virtualization if it
wrapped a section in one `InsetGroupedList`. The list builds the card cell by cell. Every cell keeps
the 16pt screen gutter and the `secondaryGroupedBackground` surface. `first` and `last` round the
card's corners, `only` rounds all four, and every cell but the last draws the hairline under its
row at the same insets as `InsetGroupedList`. A card split across cells has no shadow. The pure
model gives each row its `position` (New benchmarks' See all and Your points do this). Don't
hand-roll the corners in a screen.

## `NavigationChevron`

**`NavigationChevron`** `{ size?, color?, weight?, maxFontSizeMultiplier?, leavesApp? }`: the trailing `›` of a row or
text action that opens another screen, 16pt in `tertiaryLabel` unless told otherwise. It draws on
Liquid Glass and renders nothing on Material, where the ripple says the row can be tapped (M3 lists).
`ListRow`'s `showChevron`, `ArtRow`'s `accessory="chevron"` and `TextAction`'s `chevron` all use it; in
a hand-rolled row use it instead of `<Icon name="chevron.right">`, which `navigation-chevron.test.tsx`
rejects outside its short allowlist. A neutral tappable `Card` keeps a plain chevron on both: Paper's
card has no ripple to say it can be tapped. With
`leavesApp` Material draws `open.external` instead of nothing.

## `ArtRow`

**`ArtRow`** `{ art, artSize: 'compact' | 'regular' | 'large', title, titleVariant?: 'headline' | 'body', subtitle?, eyebrow?, status?, accessory?:
'checkmark' | 'chevron' | element, selected?, onPress?, onLongPress?, delayLongPress?,
longPressAccessibilityLabel?, accessibilityLabel?, wrapTarget?, testID? }`: a row of an `InsetGroupedList` that
leads with art (a board, a playlist, an icon). The slot is 36, 44 or 72pt wide (`large`, 72×92, for a climb whose holds must read, such as Home's projects shelf) and the art sets the
height; memoise `art` in the caller. Headline title (12pt above and below, 4pt to the subtitle: Home's
rows), or with `titleVariant="body"` a list to choose from: a body title, regular until selected, 10pt above
and below and 2pt to the subtitle (the board picker). Secondary subheadline subtitle, footnote eyebrow; a `status` pill wraps under the title when the two don't fit on one line. `selected` takes
`theme.selection` (the selection wash behind the row, the title emphasized in label, an accent
checkmark) and reports `selected` to assistive tech. An element accessory (a ⋯ button) is drawn
beside the row's target, not inside it, so screen readers focus it and its tap is its own. The long
press is also a `longpress` accessibility action; give it `longPressAccessibilityLabel` or VoiceOver
leaves it out. `wrapTarget` wraps the row's own target and never the element accessory: a hold
menu's anchor goes there (the picker's board rows), so the ⋯ keeps its own tap. Presses dip in
opacity, never scale.

## `StatusPill`

**`StatusPill`** `{ label, tone?: 'neutral' | 'positive' | 'warning', icon?, testID? }`: something you can't
tap ("Following", "Ready to review"). `theme.status` fill and label, caption 1 emphasized; `positive` and
`warning` tint with the semantic green or orange at 15%, never the brand violet. An optional 12pt `icon`
leads the label. It never shrinks or truncates, so put it beside text that can (`ArtRow`'s `status`).

## `EmptyState`

**`EmptyState`** `{ title, body?, actions?, size: 'screen' | 'section' | 'quiet', icon?, testID? }`:
"nothing here". `screen` fills and centres (an empty tab or pane), `section` centres inside a longer
page with 32pt above and below, `quiet` is one secondary footnote line at the gutter with a trailing
`TextAction` and no body or icon, for a shelf that came back empty.

## `BoardThumbnail`

**`BoardThumbnail`** (`components/boards/`) `{ board: { boardType, layoutId, sizeId, setIds }, size:
'compact' | 'regular' | 'large' | number | { width, height }, shape?: 'slot' | 'circle' | 'cover', accessibilityHidden? }`: a board's bare art in a 36×44, 44×56 or 72×92 slot
(or a square of `size` points). The art keeps its own aspect ratio with a `separator` hairline on it
and no tile behind it; an unknown config shows the boards glyph and a spray wall shows its cached
photo, or a camera glyph until the photo is on disk. It renders at 400px so it shares the raster
cache with board discovery. `shape="circle"` is a round window onto the middle of the board, twice as
close, for a picture so small that the whole board would be a smudge (Home's board pill). `shape="cover"` is a hairline tile with a 12pt corner and the
whole board in the middle of it, never cropped, for boards that stand in a row at one size (the gym's row in the board picker). `BoardThumbnailView` is the same slot with the art passed in, for
stories.

## `Avatar`

**`Avatar`** `{ uri?, name?, size?, accessibilityLabel?, fallback?: 'initials' | 'monogram', monogramHueIndex?, testID? }`:
a person's photo in a circle of `size` points (40 by default). A backend photo is fetched at a size
bucket near `size` × the screen scale. With no photo, or once the photo fails to load, it draws a
fallback:

- **`initials`** (the default): up to two initials of `name`, semibold at 0.4 × `size` (fixed: the
  letters are part of the circle and don't follow Dynamic Type; the name is the accessibility label),
  on an opaque grey, `avatarFallbackFill` in `theme/colors.ts`. Liquid Glass takes iOS `systemGray5`
  (`#E5E5EA` light, `#2C2C2E` dark); Material takes M3's `surfaceContainerHighest` (`#D9D9D9` /
  `#2E2E2E`). The letters take `avatarFallbackInk`, a secondary-label grey fixed per pair because
  they are about 10pt on a 24pt avatar and need 4.5:1: `#5A5A5F` (5.46:1) and `#9F9FA5` (5.29:1) on
  Liquid Glass, where iOS `secondaryLabel` would be 3.14:1 on the light grey, and the Graphite
  `secondaryLabel` on Material (4.89:1 and 6.26:1). `theme/__tests__/colors.test.ts` checks all four.
  The same pair sits behind a photo while it loads and fills `AvatarGroup`'s "+N" tile. The grey is
  opaque because avatars overlap in a group, and never the brand violet, which reads as selected and
  made every circle look alike.
- **`monogram`**: for a setter, whose name is usually an Aurora username. One letter, or two when
  the name splits at `_`, `-`, `.`, a space or camelCase (`crimp_lord` → CL, `KilterStudio` → KS).
  The fill is a top-to-bottom gradient from OKLCH lightness 0.42 to 0.30 at chroma 0.08, and the
  letters sit at lightness 0.90, 6:1 or better on the lighter end. The hue is one of eight hashed from
  the name, 35° apart from rose (355°) round to steel blue (235°), skipping the brand violet (~287°).
  A monogram is artwork: the same in light and dark mode. In a row, work out the hues once with
  `monogramHueIndexes(names)` and pass each as `monogramHueIndex`, so two neighbours never share a
  colour (a clash steps half the ring).

The letters, hues and colours live in `@boardsesh/velvet-tokens` (`monogram.ts`), on the shared
OKLCH maths in `oklch.ts` (hex ↔ OKLCH, gamut mapping by chroma, and `clampOklch` for holding a
colour to a lightness and chroma window).

