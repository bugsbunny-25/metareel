<script>
  import { fromAction } from 'svelte/attachments'
  import Icon from './Icon.svelte'
  import { dialogLayer, currentFocus, inertOnExit } from '../lib/layers.js'
  import { overlayTransition, drawerTransition } from '../lib/motion.js'

  let { onclose, header, children, footer } = $props()
  const opener = currentFocus()
</script>

<div class="overlay" transition:overlayTransition|global {@attach fromAction(inertOnExit)} onclick={onclose} role="presentation"></div>
<div
  class="drawer"
  role="dialog"
  aria-modal="true"
  transition:drawerTransition|global
  {@attach fromAction(dialogLayer, () => ({ onclose, opener }))}
>
  <div class="drawer-header">
    <div class="grow">{@render header()}</div>
    <button class="btn btn-ghost btn-icon" onclick={onclose} title="Close (Esc)" aria-label="Close"><Icon name="x" /></button>
  </div>
  <div class="drawer-body">{@render children()}</div>
  {#if footer}
    <div class="drawer-footer">{@render footer()}</div>
  {/if}
</div>
