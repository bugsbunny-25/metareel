<!-- One filter as a button that opens its choices (docs/design/app-spec.html, Watchlist filters on
     the web). options: [[value, label], …]; with multi, value is a list and several can be on.
     Filled while it is on. -->
<script>
  import Mark from './Mark.svelte'

  let { label, options, value, onpick, multi = false, on = false, align = 'left' } = $props()
  let details = $state(null)
  let open = $state(false)
  const shut = () => details?.removeAttribute('open')
  const picked = (v) => (multi ? value.includes(v) : value === v)
  function pick(v) {
    if (multi) return onpick(picked(v) ? value.filter((x) => x !== v) : [...value, v])
    onpick(v)
    shut()
    details?.querySelector('summary')?.focus({ preventScroll: true })
  }
  $effect(() => {
    if (!open) return
    const away = (e) => { if (!details?.contains(e.target)) shut() }
    document.addEventListener('click', away, true)
    return () => document.removeEventListener('click', away, true)
  })
  function onkeydown(e) {
    if (e.key === 'Escape' && details?.open) { e.preventDefault(); shut(); details.querySelector('summary')?.focus() }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<details bind:this={details} {onkeydown} ontoggle={(e) => (open = e.currentTarget.open)}>
  <summary class={{ on }}>{label}<span class="car" aria-hidden="true"></span></summary>
  <div class={['pop', { right: align === 'right' }]} role="group" aria-label={label}>
    {#each options as [v, l] (v)}
      <button type="button" aria-pressed={picked(v)} onclick={() => pick(v)}><span class="ck">{#if picked(v)}<Mark name="check" size={14} on live />{/if}</span>{l}</button>
    {:else}<p class="hint">Nothing to pick yet</p>{/each}
  </div>
</details>

<style>
  details { position: relative; }
  summary { display: inline-flex; align-items: center; gap: 8px; height: 36px; padding: 0 14px; border-radius: 18px; box-shadow: inset 0 0 0 1px var(--border-strong); color: var(--text-primary); font: 600 14px/1 var(--font-sans); white-space: nowrap; cursor: pointer; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary:hover { background: var(--bg-elevated); }
  summary.on { background: var(--accent-primary); color: var(--accent-on); box-shadow: none; }
  .car { border: 4px solid transparent; border-top-color: currentColor; border-bottom: 0; }
  .pop { position: absolute; left: 0; top: 42px; z-index: 20; display: grid; gap: 1px; min-width: 210px; max-height: 360px; padding: 6px; overflow-y: auto; border-radius: 14px; background: var(--bg-surface); box-shadow: 0 18px 50px -12px rgb(0 0 0 / 0.55), 0 0 0 1px var(--border-subtle); transform-origin: top left; }
  .pop.right { left: auto; right: 0; transform-origin: top right; }
  details[open] .pop { animation: menu-in var(--dur-fast) var(--ease-out); }
  button { display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 6px 10px 6px 6px; border: 0; border-radius: 8px; background: none; color: var(--text-primary); font: 500 14px/1.2 var(--font-sans); text-align: left; cursor: pointer; }
  button:hover, button:focus-visible { background: var(--bg-elevated); outline: none; }
  button:focus-visible { box-shadow: inset 0 0 0 2px var(--focus-ring); }
  button[aria-pressed='true'] { font-weight: 700; }
  .ck { width: 16px; color: var(--accent-yours); }
  p { margin: 8px; }
</style>
