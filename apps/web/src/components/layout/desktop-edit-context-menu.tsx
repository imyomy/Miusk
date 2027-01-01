import { useEffect, useRef, useState } from 'react'
import type { ComponentType, SVGProps } from 'react'
import type { DesktopEditAction, DesktopEditContextMenuRequest } from '@miusk/shared'
import ContentCopyIcon from '~icons/material-symbols/content-copy-outline-rounded'
import ContentCutIcon from '~icons/material-symbols/content-cut-rounded'
import ContentPasteIcon from '~icons/material-symbols/content-paste-rounded'
import SelectAllIcon from '~icons/material-symbols/select-all-rounded'
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuShortcut } from '@/components/ui/menu'
import { getDesktopBridge } from '@/lib/desktop'

/** DOM `contextmenu` 与主进程回传的编辑菜单请求之间允许的最大间隔。 */
const DOM_CONTEXT_MENU_MAX_AGE = 200

interface EditMenu extends DesktopEditContextMenuRequest {
  clientX: number
  clientY: number
  /** 右键时持有焦点的元素；主进程的编辑命令只作用于焦点元素，而菜单取得焦点时输入框会失焦。 */
  target: HTMLElement | null
  /** 文本框失焦时选区被折叠，执行命令前需要恢复。 */
  selection: { control: HTMLInputElement | HTMLTextAreaElement; start: number; end: number } | null
}

function captureSelection() {
  const { activeElement } = document
  if (activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement) {
    return activeElement.selectionStart === null || activeElement.selectionEnd === null ? null
      : { control: activeElement, start: activeElement.selectionStart, end: activeElement.selectionEnd }
  }
  return null
}

export function DesktopEditContextMenu() {
  const [menu, setMenu] = useState<EditMenu | null>(null)
  const lastContextMenu = useRef<{ clientX: number; clientY: number; ts: number } | null>(null)

  useEffect(() => {
    const contextMenu = getDesktopBridge()?.contextMenu
    if (!contextMenu) return
    const close = () => setMenu(null)
    const onContextMenu = (event: MouseEvent) => {
      setMenu(null)
      lastContextMenu.current = { clientX: event.clientX, clientY: event.clientY, ts: performance.now() }
    }
    const unsubscribe = contextMenu.onEditMenu((request) => {
      const recent = lastContextMenu.current
      // DOM 事件先于主进程请求到达，且坐标是缩放安全的 CSS 像素。
      const fresh = recent !== null && performance.now() - recent.ts < DOM_CONTEXT_MENU_MAX_AGE
      setMenu({
        ...request,
        clientX: fresh ? recent.clientX : request.x,
        clientY: fresh ? recent.clientY : request.y,
        target: request.isEditable && document.activeElement instanceof HTMLElement ? document.activeElement : null,
        selection: request.isEditable ? captureSelection() : null,
      })
    })
    window.addEventListener('contextmenu', onContextMenu, true)
    window.addEventListener('blur', close)
    window.addEventListener('scroll', close, true)
    return () => {
      unsubscribe()
      window.removeEventListener('contextmenu', onContextMenu, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [])

  const mod = getDesktopBridge()?.platform === 'darwin' ? '⌘' : 'Ctrl+'

  function perform(action: DesktopEditAction) {
    if (!menu) return
    menu.target?.focus({ preventScroll: true })
    if (menu.selection && menu.selection.control.isConnected) {
      const { control, start, end } = menu.selection
      try {
        control.setSelectionRange(start, end)
      } catch {
        // Ignore input types that do not support selection ranges.
      }
    }
    setMenu(null)
    getDesktopBridge()?.contextMenu.performEdit(action)
  }

  function item(
    label: string,
    Icon: ComponentType<SVGProps<SVGSVGElement>>,
    action: DesktopEditAction,
    enabled: boolean,
    key: string,
  ) {
    return (
      <MenuItem
        className="min-h-9 gap-2.5 px-3 py-1.5"
        disabled={!enabled}
        onClick={() => perform(action)}
      >
        <Icon aria-hidden="true" />
        {label}
        <MenuShortcut>{mod}{key}</MenuShortcut>
      </MenuItem>
    )
  }

  return (
    <Menu modal={false} open={menu !== null} onOpenChange={(open) => { if (!open) setMenu(null) }}>
      <MenuPopup
        align="start"
        anchor={menu && {
          getBoundingClientRect: () => ({
            x: menu.clientX,
            y: menu.clientY,
            top: menu.clientY,
            left: menu.clientX,
            right: menu.clientX,
            bottom: menu.clientY,
            width: 0,
            height: 0,
          }),
        }}
        className="min-w-40 max-w-56"
        onMouseDown={(event) => event.preventDefault()}
        side="bottom"
        sideOffset={2}
      >
        {menu && (menu.isEditable ? (
          <>
            {item('剪切', ContentCutIcon, 'cut', menu.canCut, 'X')}
            {item('复制', ContentCopyIcon, 'copy', menu.canCopy, 'C')}
            {item('粘贴', ContentPasteIcon, 'paste', menu.canPaste, 'V')}
            <MenuSeparator />
            {item('全选', SelectAllIcon, 'selectAll', menu.canSelectAll, 'A')}
          </>
        ) : item('复制', ContentCopyIcon, 'copy', menu.canCopy, 'C'))}
      </MenuPopup>
    </Menu>
  )
}
