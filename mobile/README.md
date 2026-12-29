# metareel mobile

The React Native (Expo SDK 59 beta) app for metareel, for phones, foldables and
tablets on Android and iOS.

It talks to a metareel server with a session token (`Authorization: Bearer
mrs_…`) from a "remember this device" sign-in, never an API key and never
cookies. An optional home-network address is used over plain HTTP only after
`POST /api/v1/auth/probe` proves it is the same server.

## Layout

| Path | What |
|---|---|
| `src/app/` | Routes (Expo Router): `sign-in`, `search` and the `log` sheet (full screen), and the tab shell `(tabs)/` (Tonight, TV, Movies, You, which also holds the Diary and the disc collection; Settings is behind You's gear; search is the last tab, `(search)/find`: on iOS the system's search tab, so in the iPhone Duo's side strip too, on Android the round button beside the bar). Until you type it is Discover (`src/screens/DiscoverRails.tsx`; its full pages are `(search)/discover/[page]`), read through `src/data/discover-queries.ts` with the rules in `src/data/discover.ts`. `/search` over the tabs only looks one title up, to log it or to put it on a list. Small sheets (`film-filter`, `add-to-list`, `list-form`, `title-menu`) are form sheets built on `src/layout/SheetPage.tsx`; `setup` is first-run setup |
| `src/app/(tabs)/_layout.tsx` | Android: one navigator for every window size, a bar floating over the content on compact windows and a rail on medium/expanded ones. Drawn by `src/layout/TabBar.tsx`; scroll views in the tabs pad their end with `useTabBarSpace` so the last item clears the bar |
| `src/app/(tabs)/_layout.ios.tsx` | iOS: the system tab bar (`NativeTabs`), which iOS places itself (side strip on iPhone Duo, sidebar on iPad) |
| `src/layout/root-header.tsx` | Tab-root titles and actions: native large-title bar and toolbar buttons on iOS, a title row on Android |
| `src/app/(tabs)/(home,tv,movies,you,search)/` | Each tab is its own stack; the pages they share (titles, shows, people, charts, stats, settings…) are routes inside every tab, so the bar or rail stays on screen and Back returns within the tab |
| `src/auth/` | Session store (Keychain/Keystore), sign-in, the home-URL probe, address validation |
| `src/net/endpoint.ts` | Picks the public or verified home URL per request; drops the home URL on a network error |
| `src/api/` | `schema.ts` (generated from `internal/openapi/spec/public.yaml`) and the typed client |
| `src/query/` | TanStack Query, its cache persisted to SQLite |
| `src/theme/` | `tokens.ts` (generated from `app/src/tokens.css`) and `useTheme()` (dark first) |
| `src/notifications/` | New-episode reminders: `plan.ts` (pure: upcoming episodes → reminders), `reminders.ts` (permission, settings switch, keeping the OS schedule in step), `use-reminders.ts` (sync on launch/foreground, open the show on tap) |
| `src/widgets/` | Home and lock screen widgets (`expo-widgets`): Up next and Break-even, SwiftUI on iOS and Compose on Android, fed from `GET /me/glance` by `sync.ts` |
| `src/assistant/` | What Siri, Shortcuts and Android's app functions know and do: `words.ts` (pure: the snapshot and the spoken answers), `sync.ts` (writes it down whenever the widgets refresh, empties it on sign-out), `intents.ts` (queues what was said in the outbox), `native.ts` / `native.ios.ts` (the bridge) |
| `app-intents/` | iOS: the six Siri and Shortcuts actions in Swift, compiled into the app by `expo-app-intents` |
| `modules/shortcuts/` | Android: the shortcuts on the app's icon, and the same six actions as app functions (Android 16) |
| `src/nowshowing/` | "Now showing": iOS Live Activity / Android ongoing notification for the film you're watching, ending with a pre-filled log |
| `src/layout/window-class.ts` | Material window size classes (compact < 600 dp ≤ medium < 840 dp ≤ expanded) |
| `src/layout/CollectionScreen.tsx` | The TV and Movies tabs: a pinned To watch / Upcoming switch, list cards or a poster grid (kept per tab and segment: To watch and Upcoming each remember their own), collapsible groups, a summary line; grouping in `src/data/collections.ts` |
| `src/app/(tabs)/(you)/you.tsx`, `.../stats.tsx` | You: profile, statistics tiles, this year, cinema plans' break-even and savings, genres, your shows and films; Detailed stats (Shows / Movies) from `GET /me/stats/detailed` |
| `src/log/` | The log sheet's form (`form.ts`: one form for new and edited watches, every field, tested), zones and sections |
| `src/screens/ListView.tsx`, `src/data/lists.ts` | Your lists: reading, editing, dragging into order (`src/layout/DragList.tsx`) |
| `src/data/spoilers.ts` | What an episode you haven't seen may show; every place that names one goes through it |
| `src/layout/ListDetail.tsx` | List and detail side by side on medium/expanded windows (Diary, TV, Movies); on a half-open book foldable (Android, or iPhone Duo via UIKit's division region) the split sits on the fold |
| `src/screens/` | Title, Show and Watch views, used as screens and in the detail pane |
| `modules/widget-props/` | Reads an Android widget's contents back, so its ticks reach the app |
| `modules/gesture-exclusion/` | Android: keeps the system's back swipe off a control near the screen's edge, such as the stars |
| `modules/soft-mask/` | A view that fades its children in from the top: the artwork's blur (`src/components/ArtworkBlur.tsx`) |
| `modules/fold-info/` | Local Expo module: the fold's bounds, orientation, posture (`useFold`, `isTabletop`, `isBookSplit`) from Jetpack WindowManager (Android) and UIKit reserved regions (iPhone Duo, iOS 27.1+) |
| `plugins/with-home-http.js` | Config plugin: plain HTTP for the home address (iOS: local hosts only; Android: any host, cleartext permitted app-wide) |

`ios/` and `android/` are generated by `npx expo prebuild` and not committed.

## Decisions

- **Layout follows the window's width, never the device.** Android has one navigator for every size, because
  swapping navigators when a foldable opens would lose scroll and form state. iOS uses the system's bars,
  which place themselves on iPhone Duo and iPad. List and detail is a layout, not separate routes.
- **A change of Android's display size restarts the app.** Handling it ourselves (`density` in
  `configChanges`) left text measured at the old scale.
- **Only repeatable writes are queued offline:** logs (by `client_key`), episode ticks, watchlist changes and titles
  put in or taken out of a list, sent in order. Making, renaming and reordering a list need a connection. A 4xx other than 408 or 429 stops that write and offers Retry and Discard. Editing or
  deleting a saved watch needs a connection. The end time is taken at the tap.
- **The home address never gets the token before it proves itself** (the probe above). On the home network the
  token then travels unencrypted: an accepted risk, off by default.
- **No server address or secret in a build:** the repo, the bundle and the APK are public.
- **Location is only read in the foreground,** isn't stored on the server and is stripped from its logs.
- **Widget code runs apart from the app:** no hooks, no app state, only `@expo/ui`'s own component names (a
  renamed import draws an error; `widgets-props.test.ts` checks), so each platform has its own file. The app
  takes a widget's ticks before it redraws it and before a sign-out blanks it, or they would be lost. A tick is
  named after its episode, so a press on a row that just changed does nothing.
- **Assistants answer from what the app wrote down,** never from the server, so they work offline and with the app
  closed. A tick or a log waits with the time it was said and goes through the outbox when the app next runs;
  one said for another account is dropped. Until the preferences are known, episode names are left out.
- **Renaming a type or parameter in `app-intents/` breaks the shortcuts people have made with it.**
- **No crash reporting service.**

## Develop

Needs Node 26+, Xcode (iOS) and the Android SDK with Android Studio's bundled
JDK (Gradle 9.4 doesn't run on JDK 27 yet).

```bash
npm ci
npm run ios                     # dev build on a simulator, e.g. -- --device "iPhone Duo"
JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home" npm run android
```

iOS dependencies are Swift packages, not CocoaPods (`ios.useCocoaPods: false`): there is no `Podfile.lock`
or workspace, so open `ios/metareel.xcodeproj`, and trust Expo's macros when Xcode asks (`-skipMacroValidation` in
a script). After adding or removing a native package, run `npx expo prebuild --platform ios` again; coming from an
`ios/` made with CocoaPods, add `--clean`. `tools/patch-spm.mjs` runs after each install and works around prebuilt
headers Expo hasn't published yet: with every SDK update, try a prebuild without it and delete it once that works.

The local modules use Expo Modules API 2.0, except where it can't do the job yet: `fold-info` on Android has to
know the fold before the first screen is drawn (2.0 has no create hook in Kotlin), and `gesture-exclusion` and
`soft-mask` are views (still experimental).

The SDK is a beta until Expo 59 is stable (January 2027): move to it with
`npx expo install expo@latest --fix`. TypeScript stays on 6 and ESLint on 9
until Expo supports newer ones.

When upgrading, run `npx expo install --check` and `npx expo-doctor`. If tests
then can't find `expo-modules-core`, npm nested it under `expo`: delete
`node_modules` and `package-lock.json` and install again. Keep
`expo-asset` installed directly so `expo-sqlite` can resolve it after a clean
install even when npm nests Expo's own copy.

Recheck the npm overrides with each SDK upgrade.

- `react-dom` follows Expo's exact React version to keep the peer versions in sync.
- `openapi-typescript` still declares a TypeScript 5 peer. API generation uses the same TypeScript 6 as Expo.
- The React Native Jest preset pulls in an older `test-exclude` with the callback-based glob API. Version 7 works with the patched `glob` and `minimatch` releases.
- `react-native-svg` pulls in `css-select` with an older selector parser and `domutils`, both with open advisories. Keep `css-what` at 8.1 and `domutils` at 4.1.2 or later until the upstream ranges include the fixes.
- `simple-plist` (Expo's config plugins) and `jsdom` (Jest) ask for `plist` 3 and `parse5` 7, which have open advisories. Drop both overrides when their ranges allow the fixed versions.

Sign in to a local test server (development builds accept `http://`): run
metareel on a copy of the database (see `.claude/skills/local-verification`),
then use `http://localhost:<port>` on the iOS simulator or
`http://10.0.2.2:<port>` on the Android emulator.

Checks (all run in CI, `.github/workflows/mobile.yml`):

```bash
npm run typecheck && npm run lint && npm test
npm run check:generated         # API types, theme tokens and the license list match their sources
npm run check:compiler          # React Compiler optimizes every component (lists any it skips, and why)
```

After changing `internal/openapi/spec/public.yaml` run `npm run gen:api`;
after changing `app/src/tokens.css` run `npm run gen:theme`.

Icons: every app and web icon comes from one drawing in `tools/gen-icons.mjs`
(the reel). `npm run gen:icons` writes the iOS 26 Icon Composer bundle
(`assets/metareel.icon`: light, dark, tinted and clear), the Android adaptive
icon (one fixed dark icon, plus the monochrome layer for themed icons), the
notification icon, the light and dark splash images, and the favicons in
`app/public` and `web/public`. Icons are native, so a dev build must be rebuilt
to show a change.

## Trying the assistants

iOS: open the Shortcuts app, make a shortcut and search for metareel. Siri itself needs a real iPhone.

Android: hold the app's icon for its shortcuts. The app functions can be called from a computer
(Android 16 or later):

```bash
adb shell cmd app_function list-app-functions --package io.github.bugsbunny25.metareel
adb shell "cmd app_function execute-app-function --package io.github.bugsbunny25.metareel \
  --function 'expo.modules.shortcuts.BaseMetareelAppFunctionService#whatsNext' --parameters '{}'"
```

The others are `whatToWatch`, `markNextEpisodeWatched` (`{"show":"…"}`), `logFilm` (`{"film":"…"}`),
`searchTitles` (`{"text":"…"}`) and `openList` (`{"list":"…"}`).

### Gemini testers

Gemini can call these only for an app in Google's Connected Apps preview, and before a production
release only for testers you list. Nothing becomes public. Steps as of December 2026
([Google's guide](https://developer.android.com/ai/appfunctions/create-manage-connected-apps)):

1. [Apply for the preview](https://connected.google.com/console/help/?apply), then sign in to the
   [Connected Console](https://connected.google.com/console) and accept its terms.
2. The app must exist in Play Console with a store listing, and you need an `.aab` of it. EAS builds an APK
   by default; a build profile with `"buildType": "app-bundle"` gives the bundle.
3. Connected Console: Create app → Connected app → name and category → **Android MCP** → pick the Play app
   (this can't be changed later).
4. Fill in the app details: a 512×512 icon, a description under 30 words, at least three capabilities,
   three example prompts (two starting with `@metareel`, one in plain words), and links to a privacy policy
   and terms.
5. Play Console: Testing → Internal testing → new release → upload the `.aab`. Check that it says app
   functions were detected, then **Submit connected app and continue**. The release can stay a draft.
6. Connected Console: Versions → make the version available to testers. Test your app → Add testers: an
   email list of `@gmail.com` addresses with your own in it. Use the same list on the testing track.
7. On a tester's phone, signed in to Gemini with that address and with exactly that version of the app
   installed: type `@metareel what's next?`, or turn it on under Gemini's Settings → Connected Apps.

## Builds and releases

Builds run on EAS (signing keys stay there, never in this public repo).
One-time setup, from `mobile/`:

1. `npx eas-cli@latest login`, then `npx eas-cli@latest init` and copy the
   project ID into the `EAS_PROJECT_ID` environment variable (locally and as
   the `EAS_PROJECT_ID` variable of the `mobile` GitHub environment). It is
   not a secret.
2. `npx eas-cli@latest credentials` to let EAS create the Android keystore
   and the iOS certificates; download a backup of the Android keystore.
3. Add an `EXPO_TOKEN` secret (an Expo access token) to the `mobile` GitHub
   environment.
4. Push notifications (watchlist arrivals), optional: let EAS create an APNs
   key (`eas credentials`, iOS → Push Notifications), create a Firebase
   project with an Android app `io.github.bugsbunny25.metareel`, upload its
   FCM v1 service account key to EAS (`eas credentials`, Android → FCM V1),
   and store its `google-services.json` as an EAS file variable named
   `GOOGLE_SERVICES_JSON` (the config reads the path from that variable).
   Then set `PUSH_ENABLED=true` on the server. Local episode reminders need
   none of this.

Then:

- Every release (`release.yml`, tag `vX.Y.Z`) builds a signed APK on EAS and
  attaches it to the GitHub Release, and builds iOS for TestFlight
  (`.github/workflows/mobile-release.yml`). The app has the release's version:
  set it first with `make version V=X.Y.Z` (`docs/development.md`, "Versions"); the
  build numbers are computed from it (`version.ts`), so `eas.json` uses
  `appVersionSource: local`.
- Merges to `main` publish the JS to the EAS Update `preview` channel.
- `eas build --local` builds on this Mac with the same profiles when the
  monthly EAS quota runs out. It needs EAS CLI 28.4 or later, the first that
  builds Swift package projects without CocoaPods (`eas.json` requires it).

The APK and the JS bundle are public: they contain no server address and no
secrets.
