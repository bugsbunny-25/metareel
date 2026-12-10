<script>
  import Icon from './Icon.svelte'
  import { dialogLayer, currentFocus } from '../lib/layers.js'
  import { overlayTransition, drawerTransition } from '../lib/motion.js'

  let { onclose, header, children, footer } = $props()
  const opener = currentFocus()
  let exiting = $state(false)
</script>

<div class="overlay" class:exiting transition:overlayTransition|global onclick={onclose} role="presentation"></div>
<div
  class="drawer"
  class:exiting
  role="dialog"
  aria-modal="true"
  transition:drawerTransition|global
  onoutrostart={() => (exiting = true)}
  use:dialogLayer={{ onclose, opener, active: !exiting }}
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
