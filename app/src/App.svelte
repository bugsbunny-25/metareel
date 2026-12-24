<!-- App shell: top bar (brand, primary nav, search, theme, account), the routed page,
     the "Log a watch" dialog and toasts. Signed out, it shows the sign-in screen instead. -->
<script>
  import { onMount, untrack, tick } from 'svelte'
  import { watchSession } from './lib/session-request.js'
  import { startRecording, savedPosition, record, restore } from './lib/scroll.js'
  import { focusHeading } from './lib/route-focus.js'
  import { route, redirect, setRouteTransition } from './lib/router.svelte.js'
  import { crossFade } from './lib/view-transition.js'
  import { hoverDwell, prefetchOverview, titleKey } from './lib/prefetch.js'
  import { peek } from './lib/cache.js'
  import { top10Of } from './lib/top10now.svelte.js'
  import { scope } from './lib/scope.svelte.js'
  import { api } from './lib/api.js'
  import { session, loadSession, signOut } from './lib/session.svelte.js'
  import { loadReference } from './lib/scope.svelte.js'
  import { library } from './lib/library.svelte.js'
  import { opensItself, savedSetup } from './lib/setup.js'
  import { loadPrefs, prefs } from './lib/prefs.svelte.js'
  import { userGeneration } from './lib/user-state.js'
  import { theme, toggleTheme } from './lib/theme.svelte.js'
  import { measurePill, isScrolled } from './lib/nav-pill.js'
  import { toasts, holdToasts, releaseToasts, dismissToast } from './lib/toast.svelte.js'
  import LogWatch from './components/LogWatch.svelte'
  import AddToList from './components/AddToList.svelte'
  import ConfirmDialog from './components/ConfirmDialog.svelte'
  import { search } from './lib/search.svelte.js'
  import SearchPalette from './components/SearchPalette.svelte'
  import Icon from './components/Icon.svelte'
  import Login from './pages/Login.svelte'
  import Home from './pages/Home.svelte'
  import LazyPage from './components/LazyPage.svelte'
  import { pageFor, pageReady, prefetchLink, prefetchLikely } from './lib/pages.svelte.js'

  let logTarget = $state(null)
  let confirmRequest = $state(null)

  // ⌘K / Ctrl K anywhere; "/" when not typing in a field.
  function onWindowKey(e) {
    if (!session.user) return
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      search.open = !search.open
    } else if (e.key === '/' && !search.open && !e.target.closest?.('input, textarea, select, [contenteditable="true"], dialog')) {
      e.preventDefault()
      search.open = true
    }
  }
  // Pointing at, focusing or touching an in-app link fetches its page's chunk, so the click
  // usually finds it loaded (pages.svelte.js). One listener covers the nav and every page.
  function onLinkIntent(e) {
    if (session.user) prefetchLink(e.target.closest?.('a[href^="#/"]')?.getAttribute('href'))
  }
  // Resting a mouse on a title link for 150 ms also starts that title's overview (lib/prefetch.js),
  // unless its page is already in the read cache. Touch and pen don't hover, so they don't.
  // Only titles the server already stores (in your library, or in today's Top 10) are prefetched:
  // any other overview makes the server fetch TMDB details and ratings, 2-4 s each, which a slow
  // pass over a Discover grid would start for every poster.
  const dwell = hoverDwell((href) => {
    const [, kind, id] = href.match(/^#\/title\/(movie|tv)\/(\d+)/) ?? []
    if (!kind || !session.user || navigator.connection?.saveData) return
    if (peek(titleKey(kind, id, scope.country)) !== undefined) return
    if (!library.get(kind, id) && !top10Of(kind, id)) return
    prefetchOverview(kind, id, () => api.overview(kind, id))
  })
  function onDwellOver(e) {
    if (e.pointerType !== 'mouse') return
    const href = e.target.closest?.('a[href^="#/title/"]')?.getAttribute('href')
    if (href) dwell.enter(href)
    else dwell.leave()
  }
  function onDwellOut(e) {
    const link = e.target.closest?.('a[href^="#/title/"]')
    if (link && !link.contains(e.relatedTarget)) dwell.leave()
  }
  // Pages cross-fade when the new one can render at once (lib/view-transition.js).
  setRouteTransition((path, apply) => (pageReady(pageFor(path)) ? crossFade(apply) : apply()))
  const mac = /Mac|iPhone|iPad/.test(navigator.platform)
  const onconfirm = (r) => (confirmRequest = r)
  let bootError = $state('')
  const onlog = (t) => (logTarget = t)

  onMount(() => watchSession(() => { if (session.error) void loadSession() }))
  loadSession()

  // Once signed in: the pickers' reference lists and the library. Only the user is a
  // dependency; untrack keeps the loaders' own reads from re-running this.
  // Signed out (or the session ended): close what the shell had open for the last user,
  // since this component stays mounted and the next sign-in would reopen it.
  $effect(() => {
    if (!session.user) {
      untrack(() => {
        logTarget = null
        confirmRequest = null
        search.open = false
        accountOpen = false
        bootError = ''
      })
      return
    }
    untrack(() => {
      bootError = ''
      prefetchLikely()
      // Preferences after the reference lists, so a saved country/service pair is checked against them.
      const gen = userGeneration()
      Promise.all([loadReference().then(loadPrefs), library.load()]).catch((err) => {
        if (gen === userGeneration()) bootError = err.message
      })
    })
  })

  // The ids in each route (pageFor in pages.svelte.js decides which page it is).
  const titleMatch = $derived(route.path.match(/^\/title\/(movie|tv)\/(\d+)$/))
  const showMatch = $derived(route.path.match(/^\/show\/(\d+)$/))
  const personMatch = $derived(route.path.match(/^\/person\/(\d+)$/))
  const episodeMatch = $derived(route.path.match(/^\/episode\/(\d+)\/(\d+)\/(\d+)$/))
  const watchMatch = $derived(route.path.match(/^\/watch\/(\d+)$/))
  const discMatch = $derived(route.path.match(/^\/collection\/(\d+)$/))
  const listMatch = $derived(route.path.match(/^\/list\/(\d+)$/))
  const yearMatch = $derived(route.path.match(/^\/year\/(\d{4})$/))
  const page = $derived(pageFor(route.path))
  // Pages that moved; old links still land on the right one.
  $effect(() => {
    if (route.path === '/up-next') redirect(route.query.tab === 'movies' ? '/movies' : '/tv')
    if (route.path === '/charts') redirect('/discover', route.query)
  })
  // First-run setup opens by itself on Home, for an account with nothing in it (lib/setup.js).
  $effect(() => {
    if (route.path !== '/' || !session.user || !prefs.loaded || !library.loaded) return
    if (opensItself({ done: !!prefs.values.setup_done, empty: !library.byKey.size, saved: savedSetup(session.user.username) })) redirect('/setup')
  })
  // Nav groups: the pages each tab owns.
  const TAB_OF = { show: 'tv', episode: 'tv', watchlist: 'movies', ...Object.fromEntries(['diary', 'watch', 'lists', 'list', 'collection', 'disc', 'library', 'statsDetailed', 'stats', 'year', 'settings', 'import'].map((p) => [p, 'you'])) }
  const PLACES = [['home', 'Home', '#/', 'home'], ['tv', 'TV', '#/tv', 'tv'], ['movies', 'Movies', '#/movies', 'film'], ['discover', 'Discover', '#/discover', 'compass'], ['you', 'You', '#/you', 'person']]
  const tab = $derived(TAB_OF[page] ?? page)

  $effect(() => {
    const NAMES = { title: 'Title', tv: 'TV', movies: 'Movies', show: 'Episodes', episode: 'Episode', watch: 'Watch', person: 'Person', discover: 'Discover', watchlist: 'Watchlist', library: 'Library', diary: 'Diary', you: 'You', lists: 'Lists', list: 'List', year: 'Your year', setup: 'Set up', statsDetailed: 'Statistics', stats: 'Year in review', settings: 'Settings', import: 'Import', collection: 'Collection', disc: 'Disc', missing: 'Not found' }
    document.title = NAMES[page] ? `${NAMES[page]} · metareel` : 'metareel'
  })
  // Scroll: Back and Forward (and a reload) return to where that entry was left, waiting for
  // the page to be tall enough (pages paint from the read cache first, lib/cache.js). A new
  // page starts at the top; a new entry for the same path (a filter or tab in the query)
  // keeps your place. Focus moves to the new page's heading when the path changes.
  startRecording()
  let lastPath = route.path
  $effect(() => {
    const entry = route.entry
    const path = route.path
    untrack(() => {
      const moved = path !== lastPath
      lastPath = path
      const y = entry.pop || entry.initial ? savedPosition(entry.id) : undefined
      if (y === undefined && moved) window.scrollTo({ top: 0, behavior: 'instant' })
      // After tick the page's own effects have run, so one painted from the cache is in the DOM
      // and the first frame is already at the saved position.
      tick().then(() => {
        if (y !== undefined) restore(y)
        else if (entry.pop) restore(0)
        else record(window.scrollY)
        if (moved && !entry.initial && session.user) focusHeading()
      })
    })
  })
  // Account menu closes on outside click or Escape (same pattern as TitleMenu).
  let accountDetails = $state(null)
  let accountOpen = $state(false)
  const closeAccount = () => {
    accountOpen = false
    accountDetails?.removeAttribute('open')
  }
  $effect(() => {
    if (!accountOpen) return
    const away = (e) => { if (!accountDetails?.contains(e.target)) closeAccount() }
    document.addEventListener('click', away, true)
    return () => document.removeEventListener('click', away, true)
  })
  function onAccountKey(e) {
    if (e.key === 'Escape' && accountDetails?.open) {
      e.preventDefault()
      closeAccount()
      accountDetails.querySelector('summary')?.focus()
    }
  }
  // On a phone the nav scrolls sideways; keep the current page's link in view,
  // and position the sliding active-tab pill behind it.
  let nav = $state(null)
  let pill = $state({ left: 0, width: 0, visible: false })
  let pillReady = $state(false)
  function syncPill() {
    const next = measurePill(nav)
    pill = next
    if (next.visible && !pillReady) requestAnimationFrame(() => (pillReady = true))
  }
  $effect(() => {
    tab
    page
    if (!nav) return
    nav.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    tick().then(syncPill)
  })
  $effect(() => {
    if (!nav) return
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(syncPill) : null
    ro?.observe(nav)
    document.fonts?.ready?.then(syncPill)
    return () => ro?.disconnect()
  })

  // Header hairline appears softly once the page scrolls beneath the sticky bar.
  let scrolled = $state(false)
  $effect(() => {
    const update = () => (scrolled = isScrolled(window.scrollY))
    update()
    window.addEventListener('scroll', update, { passive: true })
    return () => window.removeEventListener('scroll', update)
  })
  $effect(() => {
    route.entry
    tick().then(() => (scrolled = isScrolled(window.scrollY)))
  })

  // A toast's button does its thing and takes the toast away, and with it the pointer or focus
  // that was holding the others.
  function act(t, a) {
    dismissToast(t.id)
    releaseToasts('focus')
    releaseToasts('pointer')
    a.run()
  }

  // Rotate the theme icon only when the user clicks it (not on initial paint).
  let themeSpin = $state(false)
  function onToggleTheme() {
    themeSpin = true
    toggleTheme()
  }
</script>

<svelte:window onkeydown={onWindowKey} />
<svelte:document onpointerover={(e) => { onLinkIntent(e); onDwellOver(e) }} onpointerout={onDwellOut} onpointerdown={() => dwell.leave()} onfocusin={onLinkIntent} ontouchstart={onLinkIntent} />

{#if !session.ready}
  <div class="boot" aria-busy="true" aria-label="Loading"></div>
{:else if session.error}
  <main class="boot unavailable">
    <section>
      <h1>Couldn’t check your session</h1>
      <p role="alert">{session.error}</p>
      <button class="btn-primary" onclick={loadSession}>Retry</button>
    </section>
  </main>
{:else if !session.user}
  <Login />
{:else if page === 'setup' || page === 'year'}
  <!-- On their own, without the menu. -->
  <main>{#if page === 'setup'}<LazyPage name="setup" />{:else}{#key route.path}<LazyPage name="year" year={+yearMatch[1]} />{/key}{/if}</main>
{:else}
  <header class="bar" class:scrolled>
    <a class="brand" href="#/">metareel</a>
    <nav class="primary" aria-label="Primary" bind:this={nav}>
      <span
        class="nav-pill"
        class:visible={pill.visible}
        class:ready={pillReady}
        style:transform="translateX({pill.left}px)"
        style:width="{pill.width}px"
        aria-hidden="true"
      ></span>
      {#each PLACES as [id, label, href] (id)}<a {href} aria-current={tab === id ? 'page' : undefined}>{label}</a>{/each}
    </nav>
    <div class="tools">
      <button class="search" type="button" onclick={() => (search.open = true)} aria-keyshortcuts={mac ? 'Meta+K' : 'Control+K'}>
        <Icon name="search" size={15} /><span class="label">Search</span><kbd>{mac ? '⌘' : 'Ctrl'} K</kbd>
      </button>
      <button class="icon-btn" type="button" onclick={onToggleTheme} aria-label="Switch to {theme.effective === 'light' ? 'dark' : 'light'} mode" title="Switch to {theme.effective === 'light' ? 'dark' : 'light'} mode">
        {#key theme.effective}
          <span class="theme-glyph" class:spin={themeSpin} aria-hidden="true">{theme.effective === 'light' ? '☾' : '☀'}</span>
        {/key}
      </button>
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <details class="account" bind:this={accountDetails} onkeydown={onAccountKey} ontoggle={(e) => (accountOpen = e.currentTarget.open)}>
        <summary aria-label="Account: {session.user.username}"><span class="avatar" aria-hidden="true">{session.user.username.slice(0, 1).toUpperCase()}</span></summary>
        <div class="menu">
          <p class="who">Signed in as <b>{session.user.username}</b></p>
          <a href="#/you" onclick={closeAccount}>You</a>
          <a href="#/settings" onclick={closeAccount}>Settings</a>
          <a href="#/import" onclick={closeAccount}>Import history</a>
          {#if session.user.role === 'admin'}<a href="/admin/">Admin console</a>{/if}
          <button type="button" onclick={signOut}>Sign out</button>
        </div>
      </details>
    </div>
  </header>

  {#if bootError}<p class="alert" role="alert">Some of your data didn’t load: {bootError}</p>{/if}

  <main>
    {#if page === 'home'}
      <Home {onlog} />
    {:else if page === 'watchlist'}
      <LazyPage name="watchlist" {onlog} />
    {:else if page === 'library'}
      <LazyPage name="library" {onlog} />
    {:else if page === 'discover'}
      <LazyPage name="discover" {onlog} />
    {:else if page === 'settings'}
      <LazyPage name="settings" {onconfirm} />
    {:else if page === 'import'}
      <LazyPage name="import" {onconfirm} />
    {:else if page === 'collection'}
      <LazyPage name="collection" />
    {:else if page === 'lists'}
      <LazyPage name="lists" />
    {:else if page === 'list'}
      {#key route.path}<LazyPage name="list" id={listMatch[1]} {onconfirm} />{/key}
    {:else if page === 'disc'}
      {#key route.path}<LazyPage name="disc" id={discMatch[1]} {onconfirm} />{/key}
    {:else if page === 'tv'}
      <LazyPage name="tv" {onlog} />
    {:else if page === 'movies'}
      <LazyPage name="movies" {onlog} />
    {:else if page === 'you'}
      <LazyPage name="you" />
    {:else if page === 'statsDetailed'}
      <LazyPage name="statsDetailed" />
    {:else if page === 'episode'}
      {#key route.path}<LazyPage name="episode" show={episodeMatch[1]} season={+episodeMatch[2]} episode={+episodeMatch[3]} {onlog} />{/key}
    {:else if page === 'watch'}
      {#key route.path}<LazyPage name="watch" id={watchMatch[1]} {onlog} {onconfirm} />{/key}
    {:else if page === 'show'}
      {#key route.path}<LazyPage name="show" id={showMatch[1]} {onlog} {onconfirm} />{/key}
    {:else if page === 'person'}
      {#key route.path}<LazyPage name="person" id={personMatch[1]} />{/key}
    {:else if page === 'stats'}
      <LazyPage name="stats" />
    {:else if page === 'diary'}
      <LazyPage name="diary" {onlog} {onconfirm} />
    {:else if page === 'title'}
      {#key route.path}<LazyPage name="title" kind={titleMatch[1]} id={titleMatch[2]} {onlog} />{/key}
    {:else}
      <section class="missing">
        <h1>Page not found</h1>
        <p>There’s nothing at this address. <a href="#/">Go to Home</a>.</p>
      </section>
    {/if}
  </main>

  <!-- Narrow windows: the same five places, at the bottom. -->
  <nav class="places" aria-label="Primary">
    {#each PLACES as [id, label, href, icon] (id)}<a {href} aria-current={tab === id ? 'page' : undefined}><Icon name={icon} size={22} /><span>{label}</span></a>{/each}
  </nav>

  <AddToList />
  <LogWatch bind:target={logTarget} />
  <ConfirmDialog bind:request={confirmRequest} />
  <SearchPalette bind:open={search.open} {onlog} />
{/if}

<!-- Pointer or focus on a toast keeps it up (WCAG 2.2.1); it fades in, and leaves at once. -->
<div class="toasts" role="status" aria-live="polite" onpointerenter={() => holdToasts('pointer')} onpointerleave={() => releaseToasts('pointer')} onfocusin={() => holdToasts('focus')} onfocusout={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) releaseToasts('focus') }}>
  {#each toasts.items as t (t.id)}
    <div class="toast" class:error={t.kind === 'error'}><p>{t.text}</p>{#each t.actions as a (a.label)}<button type="button" onclick={() => act(t, a)}>{a.label}</button>{/each}</div>
  {/each}
</div>

<style>
  .boot { min-height: 100vh; }
  .unavailable { display: grid; place-items: center; padding: 16px; }
  .unavailable section { width: min(400px, 100%); padding: 32px; background: var(--bg-surface); border-radius: 22px; }
  .unavailable h1 { margin: 0; font: 700 28px/1.15 var(--font-display); }
  .unavailable p { color: var(--text-muted); }
  .unavailable button { width: 100%; justify-content: center; }
  .bar { view-transition-name: top-bar; position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: 22px; height: 64px; padding: 0 var(--gutter); background: color-mix(in srgb, var(--bg-canvas) 92%, transparent); backdrop-filter: saturate(140%) blur(10px); }
  .bar::after { content: ''; position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: var(--border-subtle); opacity: 0; pointer-events: none; transition: opacity var(--dur-base) var(--ease-out); }
  .bar.scrolled::after { opacity: 1; }
  .brand { font: 700 23px/1 var(--font-display); letter-spacing: -0.02em; text-decoration: none; }
  .primary { position: relative; display: flex; align-items: center; gap: 4px; font-size: 15px; font-weight: 600; }
  .nav-pill { position: absolute; left: 0; top: 50%; height: 30px; margin-top: -15px; border-radius: 99px; background: var(--bg-elevated); opacity: 0; pointer-events: none; z-index: 0; }
  .nav-pill.visible { opacity: 1; }
  .nav-pill.ready { transition: transform var(--dur-base) var(--ease-out), width var(--dur-base) var(--ease-out), opacity var(--dur-fast) var(--ease-out); }
  .primary a { position: relative; z-index: 1; display: inline-block; padding: 6px 10px; border-radius: 99px; color: var(--text-muted); text-decoration: none; white-space: nowrap; transition: color var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out); }
  /* Press feedback (app.css has the same for buttons). */
  .primary a:active, .brand:active, .search:active, .icon-btn:active, .account summary:active { transform: scale(0.97); }
  .brand, .search, .icon-btn, .account summary { transition: transform var(--dur-fast) var(--ease-out); }
  .primary a:hover, .primary a[aria-current='page'] { color: var(--text-primary); }
  .tools { margin-left: auto; display: flex; align-items: center; gap: 8px; }
  .search { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 8px 0 12px; border: 0; border-radius: 16px; background: var(--bg-elevated); color: var(--text-muted); font: 500 13px/1 var(--font-sans); cursor: pointer; }
  .search:hover { color: var(--text-primary); }
  .search .label { min-width: 90px; text-align: left; }
  .search kbd { white-space: nowrap; padding: 3px 6px; border-radius: 5px; background: var(--bg-surface); color: var(--text-muted); font: 600 11px/1 var(--font-sans); }
  .icon-btn { display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 50%; background: var(--bg-elevated); color: var(--text-primary); cursor: pointer; font-size: 15px; }
  .theme-glyph { display: inline-block; line-height: 1; }
  .theme-glyph.spin { animation: theme-spin var(--dur-slow) var(--ease-out); }
  @keyframes theme-spin { from { opacity: 0; transform: rotate(-90deg) scale(0.72); } to { opacity: 1; transform: rotate(0deg) scale(1); } }
  .account { position: relative; }
  .account summary { list-style: none; cursor: pointer; border-radius: 50%; }
  .account summary::-webkit-details-marker { display: none; }
  .avatar { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--bg-elevated); font-weight: 700; font-size: 13px; }
  .menu { position: absolute; right: 0; top: 40px; display: grid; gap: 4px; min-width: 210px; padding: 10px; border-radius: 14px; background: var(--bg-surface); box-shadow: 0 18px 50px -12px rgb(0 0 0 / 0.55); }
  /* The menu fades both ways where the browser can animate a closing <details>, else in only. */
  @supports selector(::details-content) {
    .account::details-content { opacity: 0; transition: opacity var(--dur-base) var(--ease-out), content-visibility var(--dur-base) allow-discrete; }
    .account[open]::details-content { opacity: 1; }
  }
  @supports not selector(::details-content) {
    .account[open] .menu { animation: account-in var(--dur-base) var(--ease-out); }
  }
  @keyframes account-in { from { opacity: 0; } }
  .who { margin: 4px 8px 6px; color: var(--text-muted); font-size: 13px; }
  .menu a, .menu button { display: block; padding: 8px; border: 0; border-radius: 8px; background: none; color: var(--text-primary); text-align: left; text-decoration: none; cursor: pointer; font-size: 14px; }
  .menu a:hover, .menu button:hover { background: var(--bg-elevated); }

  .missing { padding: 60px var(--gutter); }
  .missing h1 { margin: 0 0 8px; font: 700 32px/1.1 var(--font-display); }

  .toasts { position: fixed; left: 50%; bottom: 24px; z-index: 50; display: grid; gap: 8px; transform: translateX(-50%); }
  .toast { display: flex; align-items: center; gap: 4px 12px; margin: 0; padding: 10px 16px; border-radius: 12px; background: var(--accent-primary); color: var(--accent-on); font-weight: 600; box-shadow: 0 12px 30px -10px rgb(0 0 0 / 0.5); animation: toast-in var(--dur-base) var(--ease-out); }
  .toast p { margin: 0; }
  .toast button { flex: none; margin: -4px -6px -4px 0; padding: 6px 8px; border: 0; border-radius: 8px; background: none; color: inherit; font: inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
  .toast button:hover { background: color-mix(in srgb, currentColor 14%, transparent); }
  .toast button:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
  @keyframes toast-in { from { opacity: 0; transform: translateY(6px); } }
  .toast.error { background: var(--delta-down); color: var(--bg-canvas); }

  .places { display: none; }
  @media (max-width: 860px) { .search .label, .search kbd { display: none; } .search { width: 32px; padding: 0; justify-content: center; } }
  @media (max-width: 720px) {
    .bar { height: 56px; }
    .primary { display: none; }
    .search, .icon-btn, .avatar { width: 40px; height: 40px; border-radius: 50%; }
    .menu { top: 48px; }
    .places { view-transition-name: places; position: fixed; inset: auto 0 0; z-index: 10; display: grid; grid-template-columns: repeat(5, 1fr); padding-bottom: env(safe-area-inset-bottom); background: color-mix(in srgb, var(--bg-canvas) 94%, transparent); backdrop-filter: saturate(140%) blur(10px); box-shadow: 0 -1px 0 var(--border-subtle); }
    .places a { display: grid; justify-items: center; align-content: center; gap: 4px; height: 58px; color: var(--text-muted); font: 600 11.5px/1 var(--font-sans); text-decoration: none; }
    .places a[aria-current] { color: var(--text-primary); }
    .places a:focus-visible { outline-offset: -3px; }
    main { padding-bottom: calc(58px + env(safe-area-inset-bottom)); }
    .toasts { bottom: calc(70px + env(safe-area-inset-bottom)); width: max-content; max-width: calc(100vw - 24px); }
  }
</style>
