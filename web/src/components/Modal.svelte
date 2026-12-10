<script>
  import { dialogLayer, currentFocus } from '../lib/layers.js'
  import { overlayTransition, modalTransition } from '../lib/motion.js'

  let { title, onclose, children, footer, large = false } = $props()
  const opener = currentFocus()
  let exiting = $state(false)
</script>

<div class="overlay" class:exiting transition:overlayTransition|global onclick={onclose} role="presentation"></div>
<div class="modal-wrap" class:exiting onclick={(e) => e.target === e.currentTarget && onclose()} role="presentation">
  <div
    class="modal"
    class:modal-lg={large}
    role="dialog"
    aria-modal="true"
    transition:modalTransition|global
    onoutrostart={() => (exiting = true)}
    use:dialogLayer={{ onclose, opener, active: !exiting }}
  >
    <div class="modal-header"><h2 class="modal-title">{title}</h2></div>
    <div class="modal-body">{@render children()}</div>
    {#if footer}<div class="modal-footer">{@render footer()}</div>{/if}
  </div>
</div>
