<!-- Text that changes in place, as in the user app (docs/design/follow-through.md): the old text
     rolls out and the new one rolls in (P3), or with `settle` they cross-fade (P8), for data that
     refreshed by itself. Nothing plays when it first appears. With children, `text` is only what
     decides whether it changed. -->
<script>
  import { rollIn, rollOut } from '../lib/motion.js'

  let { text, settle = false, children } = $props()

  const count = (t) => (typeof t === 'number' ? t : /^\d[\d,.]*$/.test(t ?? '') ? Number(t.replaceAll(',', '')) : null)
  let prev
  const move = $derived.by(() => {
    const was = prev
    prev = text
    const [now, then] = [count(text), count(was)]
    const num = now !== null
    return { by: settle ? 0 : num ? 9 : 18, up: num && then > now ? -1 : 1 }
  })
  // Read it before every change, so it always compares with the text on screen.
  $effect.pre(() => void move)
  // The old text leaves the flow, so the new one takes its place at once.
  function lift(e) {
    const el = e.currentTarget
    el.style.width = `${el.offsetWidth}px`
    el.style.position = 'absolute'
  }
</script>

<span class="roll">{#key text}<span class="r" in:rollIn={move} out:rollOut={move} onoutrostart={lift}>{#if children}{@render children()}{:else}{text}{/if}</span>{/key}</span>

<style>
  .roll { position: relative; display: inline-block; max-width: 100%; }
  .r { display: inline-block; left: 0; top: 0; max-width: 100%; }
</style>
