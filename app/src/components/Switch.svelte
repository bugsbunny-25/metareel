<!-- A setting that is on or off and saves by itself (P7): a real checkbox with the switch role. -->
<script>
  let { checked, onchange, disabled = false, labelledby, describedby } = $props()
</script>

<input type="checkbox" role="switch" {checked} {disabled} aria-labelledby={labelledby} aria-describedby={describedby} onchange={(e) => { const on = e.currentTarget.checked; e.currentTarget.checked = checked; onchange(on) }} />

<style>
  input { appearance: none; flex: none; position: relative; width: 50px; height: 30px; margin: 0; border-radius: 15px; background: var(--border-strong); cursor: pointer; transition: background-color var(--dur-base) var(--ease-out); }
  input::after { content: ''; position: absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgb(0 0 0 / 0.4); transition: transform var(--dur-base) var(--ease-out); }
  input:checked { background: var(--accent-yours); }
  input:checked::after { transform: translateX(20px); }
  input:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
</style>
