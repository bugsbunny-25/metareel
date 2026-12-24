# metareel mobile (Expo SDK 59 beta, React Native 0.89, npm)

Setup and commands are in `README.md`; read its "Decisions" before changing
layout, offline saving, networking or widgets. How screens look and move: `make design-spec` (see `../AGENTS.md`).

## Rules

- Expo APIs change every SDK. Before using an Expo, EAS or React Native API that isn't already
  used in this app, check the docs for the SDK version in `package.json`
  (`https://docs.expo.dev/versions/v<major>.0.0/`; index: https://docs.expo.dev/llms.txt).
- Add packages with `npx expo install <package>`, never plain `npm install`.
- `ios/` and `android/` are generated and git-ignored, even though they exist on disk. Never
  edit them: change `app.config.ts` or a config plugin in `plugins/`, then prebuild.
- The app needs its own development build (native modules, widgets), never Expo Go. After a
  native change: `npx expo prebuild --platform <p>` and rebuild.
- Routes live in `src/app/`; keep components, hooks and utils outside it.
- `src/api/schema.ts` and `src/theme/tokens.ts` are generated: change the
  OpenAPI spec or `app/src/tokens.css` and run `npm run gen:api` /
  `npm run gen:theme`, never edit them.
- Requests go through `api` from `src/auth/session.tsx`; never call `fetch`
  with the token yourself, and never send cookies.
- Lay out by window class (`useWindowClass`), never by device model.
- Use the Screening Room tokens via `useTheme()`; no hard-coded colours.
- With the React Compiler on, don't add `memo`/`useCallback`/`useMemo` for performance;
  in Reanimated code use `.get()`/`.set()`, not `.value`.

## Skills

Start with `expo-overview`, which routes to the other Expo skills. When skills disagree: this
file first, then Expo's on Expo APIs (`@expo/ui` menus and sheets, not zeego or Galeria),
Callstack's `react-native-best-practices` for measuring and profiling, and Vercel's
`vercel-react-native-skills` only as a checklist. `react-native-testing` covers RNTL v14.
Measure before acting on any performance rule.

Where the vendored skills are wrong for this app (checked 2026-11-29):

- Ignore `expo-native-ui`'s "try Expo Go first".
- Toggles go through `Toggle`: SwiftUI's on iOS, React Native's `Switch` on Android, because
  `@expo/ui`'s Compose switch gives TalkBack an unlabelled node. `expo-ui` says never use
  RN's Switch; on Android it is the right one here.
- Component files are PascalCase (`DiscView.tsx`), not kebab-case.
- `agent-device` isn't installed: profile with React DevTools (`j` in Metro) and check compiler
  coverage with `npm run check:compiler` (lists any component the React Compiler skips, and why).
- Files dropped from the vendored copies (`exclude` in `vendored.json`) may still be mentioned in
  a SKILL.md; ignore that. If the app starts using what one covers, take it out of `exclude` and
  run `make skills-update`.

## Before saying done

`npm run typecheck && npm run lint && npm test && npm run check:generated && npm run check:compiler`;
after dependency or config changes also `npx expo-doctor`.
