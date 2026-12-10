<!-- A page loaded on demand (lib/pages.svelte.js); the rest of the props go to the page.
     While its code loads, nothing shows for SKELETON_DELAY, then a heading-sized placeholder. -->
<script>
  import { pageComponent, pageError, retryPage } from '../lib/pages.svelte.js'
  import { SKELETON_DELAY, after } from '../lib/motion.js'

  let { name, ...props } = $props()
  const Page = $derived(pageComponent(name))
  const error = $derived(pageError(name))

  let slow = $state(false)
  $effect(() => {
    if (Page || error) return
    slow = false
    return after(SKELETON_DELAY, () => (slow = true))
  })
</script>

{#if Page}
  <Page {...props} />
{:else if error}
  <section class="failed" role="alert">
    <h1>This page didn’t load</h1>
    <p>The connection may have dropped, or metareel was updated since you opened it.</p>
    <div class="actions">
      <button class="btn-primary" type="button" onclick={() => retryPage(name)}>Try again</button>
      <button class="btn-secondary" type="button" onclick={() => location.reload()}>Reload metareel</button>
    </div>
  </section>
{:else if slow}
  <section class="loading" aria-busy="true" aria-label="Loading">
    <div class="skeleton title" aria-hidden="true"></div>
    <div class="skeleton line" aria-hidden="true"></div>
  </section>
{/if}

<style>
  .failed { padding: 60px var(--gutter); }
  .failed h1 { margin: 0 0 8px; font: 700 32px/1.1 var(--font-display); }
  .failed p { margin: 0 0 20px; color: var(--text-muted); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .loading { display: grid; gap: 14px; padding: 20px var(--gutter); }
  .title { width: min(320px, 60%); height: 36px; }
  .line { width: min(520px, 90%); height: 16px; }
</style>
