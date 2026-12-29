// A stack of open dialogs (drawers, modals, the glossary). Only the topmost
// one reacts to Escape and keeps Tab focus inside it, so a confirm modal over
// a drawer closes on its own and leaves the drawer open. When a layer closes,
// focus goes back to the element that opened it.
//
// Attach it to the dialog element:
//   <div role="dialog" {@attach fromAction(dialogLayer, () => ({ onclose }))}>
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

  // Svelte freezes a closing component's effects while its out-transition
  // runs, so state set in onoutrostart never reaches this action (or class:
  // directives) until the element is removed. Listen on the node itself: the
  // moment the exit starts, stop taking input, leave the Escape/Tab stack and
  // return focus, instead of 150–180 ms later.
  function onoutrostart() {
    makeInert(node)
    detach()
  }
  // Reopened mid-exit: Svelte reverses the same element rather than making a
  // new one, so undo the above and take focus back.
  function onintrostart() {
    if (active) return // the first intro: still attached
    makeInert(node, false)
    active = true
    if (!stack.length) document.addEventListener('keydown', onkeydown)
    stack.push(layer)
    observer?.observe(node, { childList: true, subtree: true })
    // After the other introstart listeners (the modal wrapper is made non-inert by its own).
    queueMicrotask(() => {
      if (active && !node.contains(document.activeElement)) (focusables(node)[0] ?? node).focus()
    })
  }
  node.addEventListener('outrostart', onoutrostart)
  node.addEventListener('introstart', onintrostart)

  return {
    update(next = {}) {
      layer.params = next
      if (next.active === false) detach()
    },
    destroy() {
      node.removeEventListener('outrostart', onoutrostart)
      node.removeEventListener('introstart', onintrostart)
      detach()
    },
  }
}

/** Takes an element that is leaving out of input and focus (or, with `on` false, puts it back). */
export function makeInert(el, on = true) {
  if (!(el instanceof HTMLElement)) return
  el.inert = on
  el.style.pointerEvents = on ? 'none' : ''
}

/**
 * Action for an element with an out-transition (a dialog's backdrop): makes it,
 * or with `parent` its parent, inert as soon as the exit starts, so clicks reach
 * the page beneath it; undone if the element is reopened mid-exit.
 */
export function inertOnExit(node, parent = false) {
  const target = () => (parent ? node.parentElement : node)
  const out = () => makeInert(target())
  const back = () => makeInert(target(), false)
  node.addEventListener('outrostart', out)
  node.addEventListener('introstart', back)
  return {
    destroy() {
      node.removeEventListener('outrostart', out)
      node.removeEventListener('introstart', back)
    },
  }
}

// The element focused right now: call in a component's <script> so the opener
// is recorded before the dialog's own elements (autofocus) take focus.
export const currentFocus = () => document.activeElement
