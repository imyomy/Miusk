const OPEN_OVERLAY_SELECTOR = [
  '[data-slot="dialog-popup"][data-open]',
  '[data-slot="alert-dialog-popup"][data-open]',
  '[data-slot="command-dialog-popup"][data-open]',
  '[data-slot="drawer-popup"][data-open]',
  '[data-slot="menu-popup"][data-open]',
  '[data-slot="context-menu-popup"][data-open]',
  '[data-slot="select-popup"][data-open]',
  '[data-slot="popover-popup"][data-open]',
  '[data-open]:is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"])',
].join(', ')

const BLOCKING_OVERLAY_ROLE_SELECTOR =
  '[aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

export function hasOpenOverlay(): boolean {
  if (document.querySelector(OPEN_OVERLAY_SELECTOR)) return true
  for (const overlay of document.querySelectorAll<HTMLElement>(BLOCKING_OVERLAY_ROLE_SELECTOR)) {
    if (
      overlay.hasAttribute('hidden') ||
      overlay.hasAttribute('data-closed') ||
      overlay.getAttribute('aria-hidden') === 'true' ||
      overlay.getAttribute('aria-modal') === 'false' ||
      overlay.closest('[data-slot="toast-viewport"], [data-slot="toast-viewport-anchored"]')
    ) continue
    if (overlay.getClientRects().length > 0) return true
  }
  return false
}

function focusable(element: Element | null | undefined): element is HTMLElement {
  if (!(element instanceof HTMLElement) || !element.isConnected) return false
  if (element.closest('[inert], [disabled], [hidden], [aria-hidden="true"]')) return false
  if (element.getClientRects().length === 0) return false
  return getComputedStyle(element).visibility !== 'hidden'
}

function unobscured(element: HTMLElement) {
  const rect = element.getBoundingClientRect()
  if (
    rect.width <= 0 ||
    rect.height <= 0 ||
    rect.top < 0 ||
    rect.left < 0 ||
    rect.bottom > window.innerHeight ||
    rect.right > window.innerWidth
  ) return false
  const x = rect.left + rect.width / 2
  const inset = Math.min(4, rect.height / 4)
  for (const y of [rect.top + inset, rect.top + rect.height / 2, rect.bottom - inset]) {
    const hit = document.elementFromPoint(x, y)
    if (!hit || !(hit === element || element.contains(hit))) return false
  }
  return true
}

export function focusVisible(element: Element | null | undefined) {
  if (!focusable(element)) return false
  if (!unobscured(element)) {
    element.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
  element.focus({ preventScroll: true })
  return document.activeElement === element
}

export function restoreFocus(
  preferred: Array<Element | null | undefined>,
  fallbacks: Array<Element | null | undefined> = [],
) {
  for (const element of [...preferred, ...fallbacks]) {
    if (focusVisible(element)) return true
  }
  const main = document.querySelector<HTMLElement>('[data-slot="app-main"]')
  return focusVisible(main)
}
