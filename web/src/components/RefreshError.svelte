<!-- A load or refresh that failed. With data already on screen (`had`) it says the refresh
     failed and how old what you see is (`at`); otherwise that it couldn't load. Retry calls
     `onretry`; `busy` disables it while that runs. -->
<script>
  import Icon from './Icon.svelte'
  import { relativeTime, shortError } from '../lib/format.js'

  let { what, error, had = false, at = null, onretry, busy = false, style = '' } = $props()
  // Keep "Showing what was loaded …" fresh while an error stays up (matches Updated.svelte).
  let now = $state(Date.now())
  $effect(() => {
    if (!had || !at) return
    const t = setInterval(() => (now = Date.now()), 15000)
    return () => clearInterval(t)
  })
  const age = $derived(had && at ? (now, relativeTime(at)) : '')
</script>

<div class="alert alert-error small" role="alert" {style}>
  <Icon name="alert" size={14} />
  <span class="grow">Couldn't {had ? 'refresh' : 'load'} {what}: {shortError(error).replace(/\.?$/, '.')}{#if age}{' '}Showing what was loaded {age}.{/if}</span>
  {#if onretry}<button class="btn btn-sm" onclick={onretry} disabled={busy}>{busy ? 'Retrying…' : 'Retry'}</button>{/if}
</div>
