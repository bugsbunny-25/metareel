<!-- The icon of a button that starts work. While that runs the button is disabled, and once it
     has taken 200 ms the icon turns into a spinner. -->
<script>
  import Icon from './Icon.svelte'

  let { busy = false, name, size = 16 } = $props()
  let slow = $state(false)
  $effect(() => {
    if (!busy) return
    const t = setTimeout(() => (slow = true), 200)
    return () => { clearTimeout(t); slow = false }
  })
</script>

{#if slow}<span class="spinner" style="width:{size}px;height:{size}px" aria-hidden="true"></span>{:else}<Icon {name} {size} />{/if}
