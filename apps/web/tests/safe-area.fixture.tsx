import '../src/styles.css'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { RouterProvider, createRootRoute, createRouter } from '@tanstack/react-router'
import { AuthStage } from '../src/components/layout/auth-stage'
import { TopBar } from '../src/components/layout/top-bar'
import { Button } from '../src/components/ui/button'
import {
  Dialog, DialogFooter, DialogHeader, DialogPopup, DialogTitle,
} from '../src/components/ui/dialog'
import {
  Drawer, DrawerFooter, DrawerHeader, DrawerPanel, DrawerPopup, DrawerTitle,
} from '../src/components/ui/drawer'
import {
  Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarProvider, useSidebar,
} from '../src/components/ui/sidebar'
import { TooltipProvider } from '../src/components/ui/tooltip'
import { ThemeProvider } from '../src/lib/theme'

function OpenSidebar() {
  const { setOpenMobile } = useSidebar()
  useEffect(() => { setOpenMobile(true) }, [setOpenMobile])
  return null
}

function SidebarScenario() {
  return (
    <SidebarProvider>
      <TooltipProvider>
        <OpenSidebar />
        <Sidebar collapsible="icon" variant="inset">
          <SidebarHeader className="h-16 flex-row items-center overflow-hidden">
            <button id="brand" type="button">Miusk</button>
          </SidebarHeader>
          <SidebarContent><div>nav</div></SidebarContent>
          <SidebarFooter>
            <button id="account" type="button">account</button>
          </SidebarFooter>
        </Sidebar>
      </TooltipProvider>
    </SidebarProvider>
  )
}

function RightDrawerScenario() {
  return (
    <Drawer open onOpenChange={() => {}} position="right">
      <DrawerPopup showCloseButton variant="inset">
        <DrawerHeader>
          <div className="flex items-center gap-2 pe-9">
            <DrawerTitle>歌词</DrawerTitle>
            <Button id="fullscreen" aria-label="全屏歌词" size="icon" variant="ghost">F</Button>
          </div>
        </DrawerHeader>
        <DrawerPanel scrollable={false} className="min-h-0 flex-1">content</DrawerPanel>
        <DrawerFooter className="flex-row items-center justify-between">
          <Button id="footer-close" type="button" variant="ghost">关闭</Button>
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}

function BottomDrawerScenario() {
  return (
    <Drawer open onOpenChange={() => {}} position="bottom">
      <DrawerPopup className="mx-auto max-w-lg">
        <DrawerHeader><DrawerTitle>筛选</DrawerTitle></DrawerHeader>
        <DrawerPanel scrollable={false}>content</DrawerPanel>
        <DrawerFooter><Button id="bottom-apply" type="button">应用筛选</Button></DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}

function ExpandedScenario() {
  return (
    <div className="lyrics-expanded fixed inset-0 z-50 flex min-h-0 flex-col">
      <div className="mx-auto flex min-h-0 w-full max-w-[100rem] flex-1 flex-col">
        <header className="pt-5 pb-2">
          <Button id="exit-fullscreen" aria-label="退出全屏" size="icon" variant="ghost">X</Button>
        </header>
      </div>
    </div>
  )
}

function DialogScenario() {
  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogPopup>
        <DialogHeader><DialogTitle>编辑标签</DialogTitle></DialogHeader>
        <DialogFooter><Button id="dialog-ok" type="button">保存</Button></DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}

const authRouter = createRouter({
  routeTree: createRootRoute({
    component: () => (
      <ThemeProvider>
        <AuthStage title="登录"><button id="auth-submit" type="button">登录</button></AuthStage>
      </ThemeProvider>
    ),
  }),
})
function AuthScenario() {
  return <RouterProvider router={authRouter} />
}

const topBarRouter = createRouter({
  routeTree: createRootRoute({
    component: () => (
      <SidebarProvider>
        <TooltipProvider>
          <div className="flex min-h-svh flex-col">
            <TopBar title="曲目" />
          </div>
        </TooltipProvider>
      </SidebarProvider>
    ),
  }),
})
function TopBarScenario() {
  return <RouterProvider router={topBarRouter} />
}

const scenarios = {
  sidebar: SidebarScenario,
  rightDrawer: RightDrawerScenario,
  bottomDrawer: BottomDrawerScenario,
  expanded: ExpandedScenario,
  dialog: DialogScenario,
  auth: AuthScenario,
  topBar: TopBarScenario,
} as const

type ScenarioName = keyof typeof scenarios

let root: ReturnType<typeof createRoot> | null = null

export function show(name: ScenarioName) {
  root ??= createRoot(document.getElementById('root')!)
  const Component = scenarios[name]
  flushSync(() => root!.render(<Component />))
}

;(window as unknown as { show: typeof show; __ready: boolean }).show = show
;(window as unknown as { __ready: boolean }).__ready = true
show('sidebar')
