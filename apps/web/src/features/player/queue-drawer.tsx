import { useEffect, useMemo, useRef, useState } from 'react'
import CloseIcon from '~icons/material-symbols/close-rounded'
import LocateIcon from '~icons/material-symbols/my-location-rounded'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import RepeatIcon from '~icons/material-symbols/repeat-rounded'
import RepeatOneIcon from '~icons/material-symbols/repeat-one-rounded'
import SearchIcon from '~icons/material-symbols/search-rounded'
import ShuffleIcon from '~icons/material-symbols/shuffle-rounded'
import { Button } from '@/components/ui/button'
import {
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@/components/ui/button-group'
import {
  ContextMenu,
  ContextMenuGroup,
  ContextMenuGroupLabel,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  Drawer, DrawerDescription, DrawerFooter, DrawerHeader,
  DrawerPanel, DrawerPopup, DrawerTitle,
} from '@/components/ui/drawer'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { SegmentedList, SegmentedListActionItem } from '@/components/ui/segmented-list'
import { useMediaQuery } from '@/hooks/use-media-query'
import { ArtworkImage } from '../music/artwork'
import { PaginationBar } from '../music/pagination-bar'
import { isPlayMode } from './playback-mode'
import { usePlayer } from './player-context'

const pageSize = 50
const pageOf = (index: number) => Math.floor(index / pageSize) + 1

export function QueueDrawer({ open, onOpenChange }: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const {
    queue,
    currentIndex,
    playMode,
    setPlayMode,
    jumpToIndex,
    removeFromQueue,
    clearQueue,
    togglePlay,
    isPlaying,
  } = usePlayer()
  const compact = useMediaQuery('(max-height: 500px)')
  const [text, setText] = useState('')
  const [page, setPage] = useState(() => pageOf(currentIndex))
  const [confirm, setConfirm] = useState(false)
  const [locateRequest, setLocateRequest] = useState(0)
  const locatePending = useRef(false)
  const [panelNode, setPanelNode] = useState<HTMLDivElement | null>(null)
  const browsing = useRef(false)
  const programmaticUntil = useRef(0)
  const query = text.trim().toLowerCase()
  // Keep positions in the original queue, including repeated songs.
  const matches = useMemo(() => {
    if (!open) return []
    return queue.flatMap((track, index) =>
      !query || track.title.toLowerCase().includes(query) ||
        track.displayArtist.toLowerCase().includes(query) ? [index] : [],
    )
  }, [open, query, queue])
  const visiblePage = Math.max(1, Math.min(page, Math.max(1, Math.ceil(matches.length / pageSize))))
  const start = (visiblePage - 1) * pageSize

  useEffect(() => {
    if (!open) {
      setText('')
      setConfirm(false)
      setPage(pageOf(currentIndex))
      browsing.current = false
      locatePending.current = false
    }
  }, [open, currentIndex])

  const scrollToCurrent = (block: 'nearest' | 'center', root = panelNode) => {
    const row = root?.isConnected
      ? root.querySelector<HTMLElement>('[aria-current="true"]')
      : null
    if (!row) return
    const viewport = row.closest('[data-slot="scroll-area-viewport"]')
    if (!(viewport instanceof HTMLElement)) {
      row.scrollIntoView({ block })
      return
    }
    programmaticUntil.current = Date.now() + 500
    const viewportRect = viewport.getBoundingClientRect()
    const rowRect = row.getBoundingClientRect()
    if (block === 'center') {
      const top =
        viewport.scrollTop +
        (rowRect.top - viewportRect.top) -
        (viewport.clientHeight - rowRect.height) / 2
      const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
      viewport.scrollTo({ top, behavior: reduceMotion ? 'auto' : 'smooth' })
      return
    }
    if (rowRect.top < viewportRect.top) {
      viewport.scrollTo({ top: viewport.scrollTop + rowRect.top - viewportRect.top - 8 })
    } else if (rowRect.bottom > viewportRect.bottom) {
      viewport.scrollTo({ top: viewport.scrollTop + rowRect.bottom - viewportRect.bottom + 8 })
    }
  }

  useEffect(() => {
    if (!open || query || locatePending.current || browsing.current) return
    const targetPage = pageOf(currentIndex)
    if (targetPage !== visiblePage) {
      setPage(targetPage)
      return
    }
    if (panelNode?.isConnected) scrollToCurrent('nearest', panelNode)
  }, [open, query, visiblePage, currentIndex, panelNode])

  useEffect(() => {
    if (!open) return
    const viewport = panelNode?.closest('[data-slot="scroll-area-viewport"]')
    if (!(viewport instanceof HTMLElement)) return
    const markBrowsing = () => {
      browsing.current = true
    }
    const onScroll = () => {
      if (Date.now() > programmaticUntil.current) browsing.current = true
    }
    const controller = new AbortController()
    const options = { passive: true, signal: controller.signal }
    viewport.addEventListener('wheel', markBrowsing, options)
    viewport.addEventListener('touchstart', markBrowsing, options)
    viewport.addEventListener('pointerdown', markBrowsing, options)
    viewport.addEventListener('keydown', markBrowsing, { signal: controller.signal })
    viewport.addEventListener('scroll', onScroll, options)
    return () => {
      controller.abort()
    }
  }, [open, panelNode, query, start, visiblePage, matches.length])

  useEffect(() => {
    if (!open || !locatePending.current || query || !panelNode?.isConnected) return
    if (pageOf(currentIndex) !== visiblePage) return
    if (!panelNode.querySelector('[aria-current="true"]')) return
    locatePending.current = false
    scrollToCurrent('center', panelNode)
  }, [open, locateRequest, panelNode, query, visiblePage, currentIndex])

  return (
    <Drawer open={open} onOpenChange={onOpenChange} position="right">
      <DrawerPopup
        showCloseButton
        variant="inset"
        className={compact ? '[&>button.absolute]:top-1' : undefined}
      >
        <DrawerHeader className={compact
          ? 'max-h-[55dvh] shrink-0 touch-pan-y gap-1 overflow-y-auto overscroll-y-contain py-1! [&>nav]:pt-0'
          : undefined}
        >
          <div className={compact ? 'flex min-h-10 items-center gap-2 pe-10' : 'flex flex-col gap-2'}>
            <DrawerTitle className="shrink-0">播放队列</DrawerTitle>
            <DrawerDescription className="truncate tabular-nums">
              当前第 {currentIndex + 1} 首
              {query ? ` · 匹配 ${matches.length} 首` : matches.length <= pageSize && `，共 ${queue.length} 首`}
            </DrawerDescription>
          </div>
          <ConnectedButtonGroup
            aria-label="播放模式"
            className="w-full max-[360px]:[&_svg]:hidden"
            onValueChange={(value) => {
              if (isPlayMode(value)) setPlayMode(value)
            }}
            size="sm"
            value={playMode}
          >
            <ConnectedButtonGroupItem className="gap-1 px-2 text-xs sm:gap-1.5 sm:px-3 sm:text-sm" value="repeat-all">
              <RepeatIcon aria-hidden="true" />
              列表循环
            </ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem className="gap-1 px-2 text-xs sm:gap-1.5 sm:px-3 sm:text-sm" value="repeat-one">
              <RepeatOneIcon aria-hidden="true" />
              单曲循环
            </ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem className="gap-1 px-2 text-xs sm:gap-1.5 sm:px-3 sm:text-sm" value="shuffle">
              <ShuffleIcon aria-hidden="true" />
              随机播放
            </ConnectedButtonGroupItem>
          </ConnectedButtonGroup>
          <div className="flex items-center gap-2">
            <InputGroup variant="pill">
              <InputGroupAddon align="inline-start"><SearchIcon /></InputGroupAddon>
              <InputGroupInput
                aria-label="搜索队列"
                placeholder="搜索队列"
                type="search"
                value={text}
                onChange={(event) => {
                  locatePending.current = false
                  setText(event.target.value)
                  setPage(1)
                  setConfirm(false)
                }}
              />
            </InputGroup>
            <Button
              size="icon"
              aria-label="定位当前曲目"
              title="定位当前曲目"
              variant="secondary"
              onClick={() => {
                browsing.current = false
                locatePending.current = true
                setText('')
                setPage(pageOf(currentIndex))
                setLocateRequest((value) => value + 1)
              }}
            >
              <LocateIcon />
            </Button>
          </div>
          <PaginationBar
            limit={pageSize}
            onPageChange={(nextPage) => {
              browsing.current = true
              setPage(nextPage)
            }}
            page={visiblePage}
            total={matches.length}
          />
        </DrawerHeader>
        <DrawerPanel key={query + ':' + start}>
          <div className="contents" ref={setPanelNode}>
          {!matches.length && (
            <p className="py-10 text-center text-sm text-muted-foreground">队列中没有匹配的曲目</p>
          )}
          <SegmentedList>
            {matches.slice(start, start + pageSize).map((index) => {
              const item = queue[index]
              const active = index === currentIndex
              return (
                <ContextMenu key={index + ':' + item.id}>
                  <ContextMenuTrigger
                    render={(props) => (
                      <SegmentedListActionItem
                        itemProps={props}
                        aria-current={active ? 'true' : undefined}
                        selected={active}
                        onClick={() => jumpToIndex(index)}
                        className="gap-3 pe-2 [&>span:first-child]:size-9 [&_.flex-1>span]:w-full [&_button[data-slot=segmented-list-action]]:w-full"
                        icon={<ArtworkImage artworkId={item.artworkId} thumbnail className="size-9 shrink-0 rounded-[10px]" kind="track" />}
                        title={<span className="block truncate">{item.title}</span>}
                        description={<span className="block truncate text-xs">{item.displayArtist}</span>}
                        trailing={
                          <>
                            <span className="text-xs tabular-nums">
                              {active ? (isPlaying ? '播放中' : '已暂停') : index + 1}
                            </span>
                            <Button
                              aria-label={`移除「${item.title}」`}
                              onClick={() => removeFromQueue(index)}
                              size="icon-sm"
                              variant="ghost"
                            >
                              <CloseIcon />
                            </Button>
                          </>
                        }
                      />
                    )}
                  />
                  <ContextMenuPopup>
                    <ContextMenuGroup>
                      <ContextMenuGroupLabel className="max-w-full truncate">
                        {item.title}
                      </ContextMenuGroupLabel>
                    </ContextMenuGroup>
                    <ContextMenuItem
                      onClick={() => (active ? togglePlay() : jumpToIndex(index))}
                    >
                      {active && isPlaying ? (
                        <PauseIcon aria-hidden="true" />
                      ) : (
                        <PlayIcon aria-hidden="true" />
                      )}
                      {active && isPlaying ? '暂停' : '播放'}
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                    <ContextMenuItem
                      onClick={() => removeFromQueue(index)}
                      variant="destructive"
                    >
                      <CloseIcon aria-hidden="true" />
                      从队列移除
                    </ContextMenuItem>
                  </ContextMenuPopup>
                </ContextMenu>
              )
            })}
          </SegmentedList>
          </div>
        </DrawerPanel>
        <DrawerFooter className={compact
          ? 'flex-row items-center justify-end pt-1 pb-1'
          : 'flex-row items-center justify-end'}>
          {confirm && <Button onClick={() => setConfirm(false)} variant="ghost">取消</Button>}
          <Button
            onClick={() => confirm ? clearQueue() : setConfirm(true)}
            variant={confirm ? 'destructive' : 'destructive-outline'}
          >
            {confirm ? `确认清空全部 ${queue.length} 首` : '清空队列'}
          </Button>
        </DrawerFooter>
      </DrawerPopup>
    </Drawer>
  )
}
