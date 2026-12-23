<!-- The line under a control whose change was refused and put back (P7). -->
<script>
  let { onretry, why = '' } = $props()
</script>

<span class="save-error" role="alert" title={why || undefined}><b aria-hidden="true">!</b> Didn’t save. <button type="button" onclick={(e) => { e.preventDefault(); e.stopPropagation(); onretry() }}>Retry</button></span>

<style>
  .save-error { color: var(--delta-down); font-size: 13px; font-weight: 600; white-space: nowrap; animation: put-back var(--dur-base) var(--ease-out); }
  @keyframes put-back { from { opacity: 0; } }
  button { padding: 4px 6px; border: 0; background: none; color: inherit; font: inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
</style>
