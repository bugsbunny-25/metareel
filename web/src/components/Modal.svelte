<script>
  import { dialogLayer, currentFocus } from '../lib/layers.js'

  let { title, onclose, children, footer, large = false } = $props()
  const opener = currentFocus()
</script>

<div class="overlay" onclick={onclose} role="presentation"></div>
<div class="modal-wrap" onclick={(e) => e.target === e.currentTarget && onclose()} role="presentation">
  <div class="modal" class:modal-lg={large} role="dialog" aria-modal="true" use:dialogLayer={{ onclose, opener }}>
    <div class="modal-header"><h2 class="modal-title">{title}</h2></div>
    <div class="modal-body">{@render children()}</div>
    {#if footer}<div class="modal-footer">{@render footer()}</div>{/if}
  </div>
</div>
