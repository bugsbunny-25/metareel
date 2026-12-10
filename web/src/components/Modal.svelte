<script>
  import { dialogLayer, currentFocus, inertOnExit } from '../lib/layers.js'
  import { overlayTransition, modalTransition } from '../lib/motion.js'

  let { title, onclose, children, footer, large = false } = $props()
  const opener = currentFocus()
</script>

<div class="overlay" transition:overlayTransition|global use:inertOnExit onclick={onclose} role="presentation"></div>
<div class="modal-wrap" onclick={(e) => e.target === e.currentTarget && onclose()} role="presentation">
  <div
    class="modal"
    class:modal-lg={large}
    role="dialog"
    aria-modal="true"
    transition:modalTransition|global
    use:inertOnExit={true}
    use:dialogLayer={{ onclose, opener }}
  >
    <div class="modal-header"><h2 class="modal-title">{title}</h2></div>
    <div class="modal-body">{@render children()}</div>
    {#if footer}<div class="modal-footer">{@render footer()}</div>{/if}
  </div>
</div>
