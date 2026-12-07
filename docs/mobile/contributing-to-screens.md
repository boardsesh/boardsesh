# Contributing to existing screens

This page is for anyone who wants to improve a screen that already exists in the Boardsesh app: the queue, the climb view, the play drawer, search, settings. It is a map. The rules and runbooks live in the docs it links to, so read those instead of looking for copies here.

## Start here

Contributions are welcome. We do not assign volunteers by default. Comment on the issue you want to work on, say what you plan to change, and start once nobody has objected. If there is no issue yet, open one first.

Good entry points right now (open and unassigned on 2026-12-07):

- [#7609](https://github.com/boardsesh/boardsesh/issues/7609): one empty-state pattern across Liked climbs, Storage, My gyms and other lists.
- [#7637](https://github.com/boardsesh/boardsesh/issues/7637): bring the Android filters sheet to the iOS shape.
- [#7639](https://github.com/boardsesh/boardsesh/issues/7639): group the rarely used account menu rows under one "Help and about" row.
- Anything open under the [`epic:climbing-experience`](https://github.com/boardsesh/boardsesh/labels/epic%3Aclimbing-experience) label.

Questions go in the issue, or on [Discord](https://discord.gg/YXA8GsXfQK).

## What we accept

- Changes to existing screens, in the native iOS and Android look, with phone and tablet layouts.
- Choices a climber can make inside the app they already have.

We do not take a second layout mode, a switch between two versions of a screen, or a parallel app that ships next to this one. One app, one set of screens, with settings where a climber would want them.

## Propose it first

Put this in the issue or the PR description:

1. Real screenshots from the iOS simulator or Android emulator, before and after. No AI-generated images. How to capture them: [docs/qa/ios-simulator-screenshots.md](../qa/ios-simulator-screenshots.md), [docs/qa/android-emulator-screenshots.md](../qa/android-emulator-screenshots.md).
2. What the climber gets, in one sentence.
3. Which tab, route or sheet changes, and how a climber gets there.

## Where code lives

- Screens: `packages/mobile/app/` (Expo Router).
- Components: `packages/mobile/src/components/`.
- Logic that web and mobile could both use: `packages/shared/*`, as pure TypeScript. A `*-react` package is only for hooks that both sides share. See "Shared Packages" in [CLAUDE.md](../../CLAUDE.md).
- Backend and GraphQL: `packages/backend`.
- Bottom sheet or route: [docs/mobile/mobile-sheets-vs-routes.md](mobile-sheets-vs-routes.md).
- Colours, type, spacing: [docs/design/ai-design-guidelines.md](../design/ai-design-guidelines.md).
- Nothing draws over the rendered climb; status goes beside it. See "Nothing over the climb" in [docs/design/ai-design-guidelines.md](../design/ai-design-guidelines.md#nothing-over-the-climb).

## Make it configurable

When you change a screen, ask what the climber should be able to show, hide, reorder or pick. Keep today's look as the default, and always give a way back to it. Two screens already do this.

### Example A: play drawer sections (#6279)

- `packages/mobile/src/lib/play-drawer-sections-preference.ts` holds the section ids, the defaults and the stored value.
- `packages/mobile/src/components/play-drawer/PlayDrawerSectionsSheet.tsx` is the sheet, with Show all, Hide all, ↑/↓ per section and Restore defaults.
- `packages/mobile/src/components/settings/use-play-drawer-section-controls.ts` feeds the sheet and Settings → Climbs & grades → Climb view (`packages/mobile/src/components/settings/climb-view/ClimbViewSettingsScreen.tsx`).
- A hidden section, or one below the fold the climber has not scrolled to, starts no queries.

The shared pieces for "ordered sections with visibility" landed with #6229. Build a new list on them rather than inventing a pattern: `packages/mobile/src/lib/section-layout.ts` (pure order and visibility rules), `packages/mobile/src/lib/section-layout-store.ts` (the same layout in the synchronous settings store) and `packages/mobile/src/components/section-layout/SectionLayoutList.tsx` (switch rows with ↑/↓). The player's Buttons tab uses all three; [docs/product/climb-view-options.md](../product/climb-view-options.md) has the steps.

### Example B: climb list rows (#6369)

- `packages/mobile/src/lib/climb-row-display.ts` is the registry of switches.
- Presets sit on top of the switches. A manual mix reads Custom.
- `climb-row-display-preference.ts` keeps a synchronous snapshot, so rows do not wait on storage.
- Steps for adding a switch: [docs/product/climb-list-rows.md](../product/climb-list-rows.md).
- The climb list's options menu (`packages/mobile/src/components/chrome/ClimbListBoardActions.tsx`) shows how a screen links to its settings from the place the climber is already looking.

### Checklist for a new preference

1. A stable id that never changes meaning.
2. A default equal to today's behaviour.
3. A versioned stored shape that ignores keys it does not know.
4. A load that retries after a failure. It must not cache the default as if it were the saved value.
   `getPreference` in `packages/mobile/src/lib/preference-store.ts` does not swallow rejections, so a failed read reaches your code.
5. A control that restores the defaults.
6. No fetches for things that are hidden.
7. Tests next to the code, in `__tests__/`.

A display preference never changes who can see what. Privacy follows [docs/product/privacy.md](../product/privacy.md) regardless of how a screen is laid out.

## Text and translations

Every visible string goes in every locale: en-US, es, fr and de. Catalogs live in `packages/shared/i18n/locales/`. Follow the glossaries: [Spanish](../i18n/i18n-spanish-glossary.md), [French](../i18n/i18n-french-glossary.md), [German](../i18n/i18n-german-glossary.md). Don't hardcode strings. See "Internationalisation" in [CLAUDE.md](../../CLAUDE.md).

## Icons

Use the app-owned `MaterialDesignIcon` wrapper for Material glyphs. It waits for
a shared Expo-managed registration store to load the `MaterialDesignIcons`
family before mounting the scoped `@react-native-vector-icons/material-design-icons` component. The shared
`Icon` component selects Expo SF Symbols on iOS and this wrapper on Android;
Material tabs, the tablet rail and configurable Paper icons use the same wrapper.
Paper's automatic selected-chip checkmark and `Appbar.BackAction` bypass its icon
setting. Supply the selected check through the configured icon renderer, disable
the automatic check, and use a configured app-bar action for the back arrow.
Keep the shared back icon's right-to-left behavior.

The `expo-font` config plugin embeds `MaterialDesignIcons.ttf` in iOS and Android
store builds. Expo recognizes the registered `MaterialDesignIcons` family
synchronously, so icons can render immediately without an asset download or
asynchronous registration. Keep the font pack excluded from native autolinking:
`expo-font` owns the native font copy. Keep the root import rather than `/static`
so the browser and builds without the embedded font retain the Expo asset fallback.
`loadRequiredFonts` only preloads an unregistered family and reports failures
through the app's error reporter with `source: icon-font`.

The plugin's font file is a native fingerprint input, including its bytes. A font
or glyph-map update must ship in a compatible native build; do not send new glyphs
to an older runtime whose embedded font does not contain them.

The wrapper's readiness check is required even with the root preload: child
icon effects can run before that preload finishes. The scoped pack's dynamic
loader resolves Android resource names through React Native's image resolver,
then treats them as download URLs. On an OTA launch that can fail instead of
using Expo's local asset lookup. It marks loading complete after a failed load,
so a persistent tab icon can retain a fallback glyph after the root preload
succeeds. Mounting the icon only after Expo confirms registration avoids that
loader path. Readiness must be shared across existing icon instances and the
root preload: if a later mount retries a failed registration successfully, tabs
that stayed mounted must appear too. Keep regression coverage for delayed and
failed registration, recovery without remounting, and Paper's real render paths.

SwiftUI controls use `systemName` or `systemImage`, and native tabs use
`expo-router/native-tabs` with `sf` names. Use logical `chevron.forward` /
`chevron.backward` for navigation so arrows mirror in right-to-left layouts.
MUI belongs to the web app.

[Expo's icon migration guidance](https://expo.dev/blog/moving-away-from-expo-vector-icons)
explains the scoped packages and the supported Expo loader. Registration-order
coverage does not substitute for verification on a reporter's affected device.

## JS or native

JS-only changes go to `main` and reach climbers by OTA. A change that moves the native fingerprint (a new native module, an Expo plugin, an SDK bump) goes to `release/next`. If you are not sure, open the PR against `main` as JS-only. The OTA compatibility comment on the PR tells you if it is wrong. Details: "JS changes land on `main`, native changes on `release/next`" in [CONTRIBUTING.md](../../CONTRIBUTING.md) and [docs/operations/mobile-store-release.md](../operations/mobile-store-release.md).

## Test it

Run `vp check`, `vp run typecheck:mobile`, `vp run test:mobile`, `vp run check:mobile-bundle` and `vp run check:mobile-simulator` (macOS only; it skips elsewhere).

Then look at it:

- iOS and Android.
- Phone and tablet.
- A 375 pt wide screen.
- Large text, from font scale 1.3 up.
- Light and dark.
- The browser build, if the screen exists there.

To try your branch on a store build without building anything, use the `pr-<number>` branch (Path A in [CONTRIBUTING.md](../../CONTRIBUTING.md)).

## Open the PR

Open it as a draft against the right branch. The description needs:

- Release Notes in climber voice, or tick "No release note needed".
- A Test plan of 1 to 5 steps, 12 words or fewer each: one tap, then what the tester sees.
- A `Risk: N/5` line with the reason.

Format and the tester loop: [docs/qa/crowdsourced-qa.md](../qa/crowdsourced-qa.md). Changes under `packages/shared/ble-protocol/`, `packages/mobile/src/lib/ble/` or `packages/mobile/modules/live-activity/ios/` also need a Bluetooth review by Fable or Astra before merge. Ask a maintainer to arrange it; a normal maintainer review does not cover it.

## Getting reviewed

- CI is green and there are no merge conflicts.
- The PR is small and about one thing.
- Before and after screenshots are in the description.
- A maintainer looks at drafts that are ready and CI-green. One maintainer review is needed to merge.

## Forks and the hosted service

You can fork the code and run your own copy. It is Apache 2.0. Using Boardsesh's accounts, data or servers as the backend of an app you distribute needs our written permission, and we do not currently grant it. The policy text is in [LEGAL.md](../../LEGAL.md#hosted-service--api-access); this page does not add to it.
