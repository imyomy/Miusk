import { Link, useRouter } from '@tanstack/react-router'
import ArrowBackIcon from '~icons/material-symbols/arrow-back-rounded'
import ChevronRightIcon from '~icons/material-symbols/chevron-right-rounded'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'
import { hasSearchValues, useBrowseSession } from '@/hooks/task-history'

export interface TopBarParent {
  label: string
  to: '/albums' | '/artists' | '/tracks' | '/playlists' | '/libraries'
}

interface TopBarProps {
  title: string
  /** 仅用于真正的下级页面，例如「专辑 › Blue Train」。 */
  parent?: TopBarParent
  /** 右侧的全局操作，例如搜索与明暗切换。 */
  children?: ReactNode
}

/** 应用顶栏。页面标题只在这里出现，也是该页唯一的 h1。 */
export function TopBar({ title, parent, children }: TopBarProps) {
  const router = useRouter()
  const session = useBrowseSession()

  const handleParent = (event: React.MouseEvent<HTMLElement>) => {
    if (!parent) return
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) return
    const history = router.history
    const state = history.location.state
    const fromList =
      (parent.to === '/albums' && state.fromAlbums) ||
      (parent.to === '/artists' && state.fromArtists)
    if (fromList) {
      event.preventDefault()
      history.back()
      return
    }
    if (parent.to === '/albums' && session?.albums && hasSearchValues(session.albums.search)) {
      event.preventDefault()
      void router.navigate({ to: '/albums', search: session.albums.search })
      return
    }
    if (parent.to === '/artists' && session?.artists && hasSearchValues(session.artists.search)) {
      event.preventDefault()
      void router.navigate({ to: '/artists', search: session.artists.search })
    }
  }

  return (
    <header className="sticky top-0 z-10 shrink-0 border-b bg-background/90 pt-[env(safe-area-inset-top,0px)] backdrop-blur-md">
      {/* 与正文同宽，标题和内容左对齐 */}
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-2 px-4 sm:px-6 lg:px-8">
        <SidebarTrigger className="md:hidden" />
        <Separator className="me-1 h-4 md:hidden" orientation="vertical" />
        {parent && (
          <>
            <Button
              aria-label={`返回${parent.label}`}
              className="sm:hidden"
              onClick={handleParent}
              render={<Link to={parent.to} />}
              size="icon-sm"
              variant="ghost"
            >
              <ArrowBackIcon aria-hidden="true" />
            </Button>
            <Link
              className="hidden shrink-0 items-center font-heading font-medium text-muted-foreground text-lg tracking-tight transition-colors hover:text-foreground sm:inline-flex"
              onClick={handleParent}
              to={parent.to}
            >
              {parent.label}
            </Link>
            <ChevronRightIcon
              aria-hidden="true"
              className="hidden size-5 shrink-0 text-muted-foreground/60 sm:block"
            />
          </>
        )}
        <h1 className="min-w-0 truncate font-heading font-semibold text-lg tracking-tight">
          {title}
        </h1>
        <div className="ms-auto flex items-center gap-1.5">{children}</div>
      </div>
    </header>
  )
}
