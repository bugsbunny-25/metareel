<!-- Text that changes in place: the old text rolls out and the new one rolls in (P3 in
     docs/design/follow-through.md). Nothing plays when it first appears, or
     when a number replaces the dash that stood for it while it loaded. A smaller number, or
     `back`, rolls the other way. `line` makes it a block that cuts off long text with an ellipsis,
     or that wraps it with `wrap`. `play` false swaps the text without motion.
     With children, `text` is only what decides whether it changed. -->
<script>
  import { rollIn, rollOut } from '../lib/motion.js'

  let { text, by = undefined, back = false, line = false, wrap = false, play = true, children } = $props()

  // 12, "1,234" and "7.5" are numbers; anything else is null.
  const count = (t) => (typeof t === 'number' ? t : /^\d[\d,.]*$/.test(t ?? '') ? Number(t.replaceAll(',', '')) : null)
  // S1 E3 comes after S1 E2, so taking an episode back rolls the other way too.
  const episode = (t) => { const m = /^S(\d+) E(\d+)/.exec(t ?? ''); return m ? m[1] * 1e4 + +m[2] : null }
  let prev
  const move = $derived.by(() => {
    const was = prev
    prev = text
    const [now, then] = [count(text), count(was)]
    const num = now !== null
    return { by: by ?? (num ? 9 : 18), up: back || (num && then > now) || (episode(text) !== null && episode(was) > episode(text)) ? -1 : 1, play: play && !(num && then === null) }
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

<span class="roll" class:line class:wrap>{#key text}<span class="r" in:rollIn={move} out:rollOut={move} onoutrostart={lift}>{#if children}{@render children()}{:else}{text}{/if}</span>{/key}</span>

<style>
  .roll { position: relative; display: inline-block; min-width: 0; max-width: 100%; }
  .r { display: inline-block; left: 0; top: 0; max-width: 100%; white-space: nowrap; }
  .line, .line > .r { display: block; }
  .wrap > .r { white-space: normal; }
  .line:not(.wrap) > .r { overflow: hidden; text-overflow: ellipsis; }
</style>
