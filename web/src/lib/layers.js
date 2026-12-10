// A stack of open dialogs (drawers, modals, the glossary). Only the topmost
// one reacts to Escape and keeps Tab focus inside it, so a confirm modal over
// a drawer closes on its own and leaves the drawer open. When a layer closes,
// focus goes back to the element that opened it.
//
// Use as an action on the dialog element:
//   <div role="dialog" use:dialogLayer={{ onclose }}>
// The dialog is labelled by its first [data-dialog-title], .drawer-title or
// .modal-title unless it already has aria-label or aria-labelledby.

const stack = []

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]'

function focusables(node) {
  return [...node.querySelectorAll(FOCUSABLE)].filter(
    (el) => (el.offsetParent !== null || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden'
  )
}

function onkeydown(e) {
  const top = stack.at(-1)
  if (!top) return
  if (e.key === 'Escape') {
    if (e.defaultPrevented) return
    e.preventDefault()
    top.params.onclose?.()
    return
  }
  if (e.key !== 'Tab') return
  const items = focusables(top.node)
  if (!items.length) {
    e.preventDefault()
    top.node.focus()
    return
  }
  const first = items[0]
  const last = items.at(-1)
  const active = document.activeElement
  if (!top.node.contains(active)) {
    e.preventDefault()
    ;(e.shiftKey ? last : first).focus()
  } else if (e.shiftKey && (active === first || active === top.node)) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && active === last) {
    e.preventDefault()
    first.focus()
  }
}

let seq = 0

// Points aria-labelledby at the dialog's title. Run again when the content
// changes: a drawer's "Loading…" title is replaced by a new element once its
// data arrives, and the label must follow it rather than dangle.
function label(node) {
  const cur = node.getAttribute('aria-labelledby')
  if (cur) {
    const el = document.getElementById(cur)
    if (el && node.contains(el)) return
  }
  const title = node.querySelector('[data-dialog-title], .drawer-title, .modal-title')
  if (!title) {
    node.removeAttribute('aria-labelledby')
    return
  }
  if (!title.id) title.id = `dialog-title-${++seq}`
  node.setAttribute('aria-labelledby', title.id)
}

export function dialogLayer(node, params = {}) {
  // The element focused when the layer opened. Captured now, before any
  // focus moves into the dialog; an autofocused child has already run by the
  // time actions run, so prefer the opener the component captured itself.
  const opener = params.opener ?? document.activeElement
  const layer = { node, params }
  if (!stack.length) document.addEventListener('keydown', onkeydown)
  stack.push(layer)

  if (!node.hasAttribute('tabindex')) node.setAttribute('tabindex', '-1')
  // A label the component set itself is left alone.
  const explicitLabel = node.hasAttribute('aria-label') || node.hasAttribute('aria-labelledby')
  let observer = null
  if (!explicitLabel) {
    label(node)
    // The title can arrive or be replaced after the first render (drawers that load).
    observer = new MutationObserver(() => label(node))
    observer.observe(node, { childList: true, subtree: true })
  }

  // Move focus in: to an element marked autofocus (Svelte only autofocuses
  // when nothing else has focus, which is never the case over a drawer),
  // else the first focusable element, else the dialog itself.
  const focusTimer = setTimeout(() => {
    // A dialog opened above this one in the meantime keeps focus.
    if (stack.at(-1) !== layer) return
    if (node.contains(document.activeElement)) return
    const items = focusables(node)
    ;(items.find((el) => el.autofocus) ?? items[0] ?? node).focus()
  })

  let active = true
  function detach() {
    if (!active) return
    active = false
    clearTimeout(focusTimer)
    observer?.disconnect()
    const i = stack.indexOf(layer)
    const wasTop = i === stack.length - 1
    if (i >= 0) stack.splice(i, 1)
    if (!stack.length) document.removeEventListener('keydown', onkeydown)
    if (!wasTop) return // a layer above this one still holds focus
    // Return focus to the opener. It may be gone, disabled or hidden by now,
    // and focus() then does nothing: keep focus in the dialog below instead
    // of leaving it on the page body.
    if (opener instanceof HTMLElement && opener.isConnected && opener !== document.body) opener.focus()
    if (stack.length) {
      const top = stack.at(-1).node
      if (!top.contains(document.activeElement)) top.focus()
    }
  }

  return {
    update(next = {}) {
      layer.params = next
      if (next.active === false) detach()
    },
    destroy() {
      detach()
    },
  }
}

// The element focused right now: call in a component's <script> so the opener
// is recorded before the dialog's own elements (autofocus) take focus.
export const currentFocus = () => document.activeElement
