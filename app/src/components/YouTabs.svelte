<!-- The parts of You (docs/design/app-spec.html, You on the web), above each of their pages. Links,
     not ARIA tabs: each is a page of its own with its own address. -->
<script>
  let { current } = $props()
  const TABS = [['you', 'Overview', '#/you'], ['diary', 'Diary', '#/diary'], ['lists', 'Lists', '#/you/lists'], ['collection', 'Collection', '#/collection'], ['library', 'Library', '#/library'], ['stats', 'Statistics', '#/you/stats']]
  let nav = $state(null)
  $effect(() => {
    current
    // A row that scrolls (phones) keeps the current one in view; the page itself doesn't move.
    const on = nav?.querySelector('[aria-current]')
    if (on && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2 })
  })
</script>

<nav aria-label="You" bind:this={nav}>
  {#each TABS as [id, label, href] (id)}<a {href} aria-current={id === current ? 'page' : undefined}>{label}</a>{/each}
</nav>

<style>
  nav { position: relative; display: flex; gap: 26px; margin: 4px var(--gutter) 0; border-bottom: 1px solid var(--border-subtle); overflow-x: auto; scrollbar-width: none; }
  nav::-webkit-scrollbar { display: none; }
  a { flex: none; display: grid; align-items: center; height: 44px; color: var(--text-muted); font: 600 15px/1 var(--font-sans); text-decoration: none; }
  a:hover, a[aria-current] { color: var(--text-primary); }
  a[aria-current] { box-shadow: inset 0 -2px 0 var(--text-primary); }
  a:focus-visible { outline-offset: -2px; }
</style>
