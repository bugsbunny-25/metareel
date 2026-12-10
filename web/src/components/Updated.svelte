<!-- "Updated 2 minutes ago" for data that refreshes on a timer; the absolute time (local and
     UTC) is in the tooltip. Re-reads the clock every 15 s so the text doesn't go stale. -->
<script>
  import { relativeTime, dateTime, dateTimeUTC } from '../lib/format.js'

  let { at } = $props()
  let now = $state(Date.now())
  $effect(() => {
    const t = setInterval(() => (now = Date.now()), 15000)
    return () => clearInterval(t)
  })
  const text = $derived((now, relativeTime(at)))
</script>

{#if at}<span class="muted small nowrap" title="{dateTime(at)} · {dateTimeUTC(at)}">Updated {text}</span>{/if}
