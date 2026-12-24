<script>
  import Icon from './Icon.svelte'
  import Roll from './Roll.svelte'

  // An external ID with a link, or a "missing" marker. A changed ID cross-fades, or rolls with `roll`.
  let { value, url, label = 'Missing', roll = false } = $props()
</script>

<Roll text={value ?? ''} settle={!roll}>{#if value}
  <span class="id-chip">
    {value}
    {#if url}
      <a href={url} target="_blank" rel="noopener noreferrer" title="Open in new tab" onclick={(e) => e.stopPropagation()}><Icon name="external" size={12} /></a>
    {/if}
  </span>
{:else}
  <span class="id-missing"><Icon name="alert" size={12} />{label}</span>
{/if}</Roll>
