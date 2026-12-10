<!-- Half-star rating, 1–10 (½ to 5 stars); null = unrated. Keyboard: arrows ±½,
     1–5 whole stars, Home/End ½ and 5, Backspace/Delete clears. Pointer picks the half under it.
     Hovering previews the half you would pick (dimmer fill, a mark under that half, the number
     beside) without changing the value until you click; touch has no hover, so it doesn't preview.
     With keyboard focus the same mark sits under the half the arrows are on. -->
<script>
  import { valueAt, fillFor, endOf } from '../lib/rating.js'

  let { value = $bindable(null), label = 'Your rating' } = $props()

  const text = (v) => (v ? `${v / 2} of 5 stars` : 'Not rated')
  const set = (v) => (value = v == null ? null : Math.min(10, Math.max(1, v)))

  let preview = $state(null)
  const shown = $derived(preview ?? value)
  const end = $derived(endOf(shown))
  const previewing = $derived(preview !== null && preview !== value)

  function onkeydown(e) {
    const k = e.key
    if (k === 'ArrowRight' || k === 'ArrowUp') set((value ?? 0) + 1)
    else if (k === 'ArrowLeft' || k === 'ArrowDown') set(value && value > 1 ? value - 1 : 1)
    else if (k === 'Home') set(1)
    else if (k === 'End') set(10)
    else if (k === 'Backspace' || k === 'Delete') set(null)
    else if (/^[1-5]$/.test(k)) set(Number(k) * 2)
    else return
    preview = null // the keyboard sets the value itself; a stale hover mustn't hide it
    e.preventDefault()
  }

  const under = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    return valueAt(e.clientX - r.left, r.width)
  }
  function onclick(e) {
    set(under(e))
  }
  function onpointermove(e) {
    if (e.pointerType !== 'touch') preview = under(e)
  }
</script>

<div class="rating">
  <div
    class="stars"
    class:previewing
    class:marking={preview !== null}
    role="slider"
    tabindex="0"
    aria-label={label}
    aria-valuemin="1"
    aria-valuemax="10"
    aria-valuenow={value ?? undefined}
    aria-valuetext={text(value)}
    {onkeydown}
    {onclick}
    {onpointermove}
    onpointerleave={() => (preview = null)}
  >
    {#each [1, 2, 3, 4, 5] as i}
      <span class="star" aria-hidden="true">
        <span class="fill" style:width={fillFor(shown, i)}>★</span>★
        {#if end?.star === i}<span class="mark {end.half}"></span>{/if}
      </span>
    {/each}
  </div>
  <span class="val" class:previewing>{shown ? `${shown / 2}` : 'Unrated'}</span>
  {#if value}<button type="button" class="clear" onclick={() => set(null)}>Clear</button>{/if}
</div>

<style>
  .rating { display: flex; align-items: center; gap: 12px; }
  .stars { display: inline-flex; gap: 2px; padding: 4px 6px; border-radius: 8px; cursor: pointer; font-size: 26px; line-height: 1; color: var(--border-strong); user-select: none; }
  .star { position: relative; display: inline-block; }
  .fill { position: absolute; inset: 0 auto 0 0; overflow: hidden; color: var(--accent-yours); }
  /* A preview is a lighter fill: what you'd pick, not what you picked. */
  .previewing .fill { opacity: 0.55; }
  /* The half the pointer (or the arrows, with keyboard focus) is on. */
  .mark { position: absolute; bottom: -5px; width: 50%; height: 2px; border-radius: 1px; background: var(--accent-yours); opacity: 0; }
  .mark.left { left: 0; }
  .mark.right { right: 0; }
  .marking .mark, .stars:focus-visible .mark { opacity: 1; }
  .val { min-width: 56px; color: var(--text-muted); font-variant-numeric: tabular-nums; }
  .val.previewing { font-style: italic; }
  .clear { border: 0; background: none; color: var(--text-muted); text-decoration: underline; cursor: pointer; }
  .stars:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
</style>
