---
name: admin-ui
description: Structure and conventions of the metareel Svelte 5 admin console in web/ (hash router with URL state, admin API client, shared components, design tokens). Use when adding or changing admin UI pages or components.
---

# Admin UI (web/)

Svelte 5 (runes) + Vite, no UI framework. Built to `web/dist` (`npm run build`) with
Vite `base: '/admin/'` and served by the Go server at /admin (the user app in `app/` owns /); the dev server proxies `/api` (`npm run dev`).

## Layout

- The console is for operations only. Chart and analytics views (Top 10, leaderboards, trends, patterns, people, discovery, new & upcoming) belong in the user app (`app/`), not here: the sidebar's "Charts, in the user app" items are `url` links out to it, and `movedTo` in `App.svelte` redirects the old `#/top10`, `#/insights` and `#/releases` routes.
- `src/App.svelte` — sidebar `NAV` grouped Overview · Charts (links to the user app) · Data · Operations · System (an item's `paths` lists every route it covers), top bar (breadcrumb, running badge, Glossary, signed-in user + Sign out / Sign in, theme toggle), stats badges.
- `src/pages/*` — one file per page; drawers (`TitleDrawer`, `RunDrawer`) are opened via the `open` query param. `MappingHub` is the Mapping page: its tabs are the original routes `/titles` (`Titles`), `/netflix` (`NetflixTitles`) and `/mapping` (`Mapping`), so old links keep working; tab pages render a `.subhead` (hint + actions), not their own page header. `DataHealth` (data-quality report + run-job buttons) `WatchFormats` (premium formats incl. the `disc` and `label` axes: add, edit, retire, logo upload with dark/light previews, and bulk logo upload matched by `<slug>.<ext>`; uploads send the raw file through `uploadWatchFormatLogo`, since `req` only sends JSON) and `Cinemas` (venues: search, a Drawer to edit details, screens and former names; delete only when no watches point at it). Tabbed pages must tag loaded data with its tab (`loaded = {tab, data}`) — rendering one tab's data in another tab's markup throws and freezes the page.
- `src/components/*` — `PageHeader` (title, one-line `desc`, `info` tip, `actions` snippet), `Kpi` (headline number + `info`, `foot` snippet, `spark` trend or `meter`, whole-tile `href`), `InfoTip`, `Glossary` (drawer, `glossary=1` query param); charts: `ColumnChart` (stacked, tooltip), `LineChart` (`percent` mode, crosshair), `Sparkline`, `HBars` (ranked bars), `SegmentBar` (parts of a whole with a clickable legend), `Legend`; plus `Pagination`, `SortTh`, `Drawer`, `Modal`, `ConfirmDialog`, `Toasts`, `Icon` (inline SVG set), `RunStatus` (incl. `partial`), `KindBadge`, `IdCell`, `RankChart`, title drawer parts shared by the FlixPatrol, Netflix and TMDB mapping drawers (`TitleIds` = the TMDB title's ID list with sources, `TitleLinks` = header links, `TitleDetailsTab`, `ChartHistoryTab`, `NetflixHistoryTab`, `RatingsTab`; all three drawers use the tabs Mapping · Details · Top 10 history · Netflix history · Ratings · Timeline (`TimelineTab`) · Credits (`CreditsTab`) · Releases (`ReleasesTab`, movies)), `ScheduleModal` (all job types; targets only for scrapes), `BackfillModal`. Charts are hand-written SVG sized with `bind:clientWidth`; no chart library.
- `src/lib/router.svelte.js` — hash router: `route.path`, `route.query`; `setQuery(patch, {replace})`, `navigate`, `href`, `intParam`.
- `src/lib/api.js` — **all data calls go to `/api/v1/admin`** (the UI never uses the key-protected public routes); sign-in calls go to `/api/v1/auth` with `client=admin` (the console's own `metareel_admin_session` cookie, separate from the user app's). The console has a sign-in only when the server requires one (`AUTH_REQUIRE_ADMIN_LOGIN`): then `App.svelte` renders `Login` instead of the shell until an admin signs in, and the header shows the user and Sign out. Otherwise there is no sign-in UI at all. A 401 from the admin API calls the handler set by `setUnauthorizedHandler`, which `src/lib/auth.svelte.js` uses to show the sign-in screen again (`auth.ready`, `auth.loginRequired`, `auth.user`). `listRuns` returns `{items, total}` from `X-Total-Count`. `getStats().runs.daily` is a zero-filled 14-day run series for the charts.
- `src/lib/format.js` — dates (UTC-safe), durations, `shortError`, ID/URL parsers (`parseTmdbInput`, `parseImdbId`, `parseRtSlug`), `links`, `downloadCSV`.
- `src/lib/glossary.js` — plain-language term definitions (`GLOSSARY`, `define(term)`); reuse them for `info` tips instead of writing new explanations inline. `src/lib/charts.js` — shared series (`RUN_SERIES`, `COVERAGE_SERIES`) and `shortDay`.
- `src/lib/toast.svelte.js`, `src/lib/confirm.svelte.js` (`await confirm({...})`), `src/lib/constants.js` (countries, providers, page sizes).
- `src/app.css` — design tokens for light (default) and dark (`prefers-color-scheme` / `data-theme`): neutral surfaces (`--bg`, `--surface`, `--surface-2/3`), `--accent`, status colours, chart palette `--c1`…`--c6` and run outcomes `--c-ok/partial/fail/run`, `--grid`. Plus all component classes (`.card`, `.kpi`, `.table`, `.btn`, `.badge-*`, `.segmented`, `.page-tabs`, `.summary-strip`, `.hbar`, `.chart-tip`, `.drawer`, …). Reuse classes and tokens; don't add per-component colours.

## Conventions

- **Page state lives in the URL query** (filters, sort, page, size, open drawer) so reload/back/share work. Derive with `$derived(route.query.x ?? default)`; change with `setQuery({...})` (use `{replace: true}` for typing/debounced search; reset `page` when filters change).
- Fetch in an `$effect` that reads the derived params and guards against stale responses (`let cancelled = false; return () => { cancelled = true }`).
- Motion follows `docs/design/app-spec.html`: a server-paged list loads through `PagedList` (keeps the old rows, dimmed when slow) and passes `listMotion` to its rows (`animate:settle`, `in:arrive`, `out:leave`), so rows move when they come or go, never for a filter, sort or page. A value that changes goes in `Roll` (`settle` when it refreshed by itself), and a button that starts a job is disabled at once with a `JobIcon`. A button that removes its row has `data-act`, so focus can move to the next row's.
- Lists: `Pagination` (25/50/100/200, first/prev/next/last, page jump) and `SortTh` (`"field"` / `"-field"`). Server-paged lists map UI sort to server sort names (see `Titles.svelte`).
- Every action gives feedback: toast on success/error, `confirm()` for destructive/irreversible actions, disabled buttons while busy.
- Empty, loading (skeleton/spinner) and error (`.alert-error`) states for every list.
- Show timestamps relative with absolute local + UTC in `title`.
- Write for a first-time reader: every page gets a one-line `desc`; metrics and jargon get an `InfoTip` (prefer `define()` from the glossary, and add new terms there). Numbers use tabular figures (`.num`; right-aligned table cells get it automatically).
- Search boxes: `.search` > `span.icon` + `.input` (the wrapper is centred with a child selector; the SVG also has class `icon`).
- Accessibility: buttons for actions, `aria-label` on icon-only controls; the build must have no a11y warnings. Every drawer/modal goes through `Drawer`/`Modal` (or `{@attach fromAction(dialogLayer, () => ({ onclose }))}`, from `src/lib/layers.js`): a layer stack where Escape closes only the topmost layer, Tab stays inside it, focus returns to the opener, and the dialog is labelled by its `[data-dialog-title]`/`.drawer-title`/`.modal-title`. Don't add window-level Escape listeners; a control that handles Escape itself calls `preventDefault()` so the layer ignores it.
- If the `/auth/session` check fails, `App.svelte` shows a "Can't reach the server" screen with Retry instead of the shell (no polling).

## Verify

`cd web && npm test && npm run build` (no warnings), then follow `local-verification` to click through the changed pages in both themes.
