<script>
  // Shown only when the server requires an admin sign-in (AUTH_REQUIRE_ADMIN_LOGIN).
  import Icon from '../components/Icon.svelte'
  import { auth, signIn, signOut } from '../lib/auth.svelte.js'

  let username = $state('')
  let password = $state('')
  let busy = $state(false)
  let error = $state('')

  // Signed in, but the console needs the admin role.
  const noAccess = $derived(auth.user && auth.user.role !== 'admin')

  async function submit(e) {
    e.preventDefault()
    busy = true
    error = ''
    try {
      await signIn(username.trim(), password)
      password = ''
    } catch (err) {
      error = err.message
    } finally {
      busy = false
    }
  }

  async function switchUser() {
    error = ''
    try {
      await signOut()
      username = ''
    } catch (err) {
      error = err.message
    }
  }
</script>

<div class="login-wrap">
  <div class="card login-card">
    <div class="brand login-brand">
      <div class="brand-mark">m</div>
      <div>
        <div class="brand-name">metareel</div>
        <div class="brand-sub">Streaming charts admin</div>
      </div>
    </div>

    {#if noAccess}
      <div class="login-title">No access</div>
      <p class="small muted">
        You're signed in as <strong>{auth.user.username}</strong> ({auth.user.role}). The admin console needs an account with the
        admin role; ask an admin to change your role.
      </p>
      <button class="btn" onclick={switchUser}><Icon name="logOut" size={14} />Sign in as someone else</button>
    {:else}
      <div class="login-title">Sign in</div>
      <p class="small muted">This server requires an admin account to use the console.</p>
      {#if error}<div class="alert alert-error small"><Icon name="alert" size={14} />{error}</div>{/if}
      <form onsubmit={submit}>
        <label class="field">
          <span class="field-label">Username</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="input" bind:value={username} autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus />
        </label>
        <label class="field">
          <span class="field-label">Password</span>
          <input class="input" type="password" bind:value={password} autocomplete="current-password" required />
        </label>
        <button class="btn btn-primary login-submit" type="submit" disabled={busy || !username.trim() || !password}>
          {#if busy}<span class="spinner"></span>{:else}<Icon name="lock" size={14} />{/if}Sign in
        </button>
      </form>
    {/if}
  </div>
</div>
