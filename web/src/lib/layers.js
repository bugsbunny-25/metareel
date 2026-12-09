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
  return [...node.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el.getClientRects().length)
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

function label(node) {
  if (node.hasAttribute('aria-label') || node.hasAttribute('aria-labelledby')) return
  const title = node.querySelector('[data-dialog-title], .drawer-title, .modal-title')
  if (!title) return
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
  label(node)
  // Title text can arrive after the first render (drawers that load).
  const observer = new MutationObserver(() => label(node))
  observer.observe(node, { childList: true, subtree: true })

  // Move focus in: to an element marked autofocus (Svelte only autofocuses
  // when nothing else has focus, which is never the case over a drawer),
  // else the first focusable element, else the dialog itself.
  const focusTimer = setTimeout(() => {
    if (node.contains(document.activeElement)) return
    const items = focusables(node)
    ;(items.find((el) => el.autofocus) ?? items[0] ?? node).focus()
  })

  return {
    update(next) {
      layer.params = next
    },
    destroy() {
      clearTimeout(focusTimer)
      observer.disconnect()
      const i = stack.indexOf(layer)
      const wasTop = i === stack.length - 1
      if (i >= 0) stack.splice(i, 1)
      if (!stack.length) document.removeEventListener('keydown', onkeydown)
      // Return focus to the opener, unless a layer above this one still holds it.
      if (wasTop && opener instanceof HTMLElement && opener.isConnected && opener !== document.body) {
        opener.focus()
      } else if (wasTop && stack.length) {
        const top = stack.at(-1).node
        if (!top.contains(document.activeElement)) top.focus()
      }
    },
  }
}

// The element focused right now: call in a component's <script> so the opener
// is recorded before the dialog's own elements (autofocus) take focus.
export const currentFocus = () => document.activeElement
