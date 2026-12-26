import { useEffect, useMemo, useRef, useState } from 'react'
import CloseIcon from '~icons/material-symbols/close-rounded'
import LocateIcon from '~icons/material-symbols/my-location-rounded'
import SearchIcon from '~icons/material-symbols/search-rounded'
import { Button } from '@/components/ui/button'
import {
  Drawer, DrawerDescription, DrawerFooter, DrawerHeader,
  DrawerPanel, DrawerPopup, DrawerTitle,
} from '@/components/ui/drawer'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { SegmentedList, SegmentedListActionItem } from '@/components/ui/segmented-list'
import { ArtworkImage } from '../music/artwork'
import { PaginationBar } from '../music/pagination-bar'
import { usePlayer } from './player-context'

const pageSize = 50
const pageOf = (index: number) => Math.floor(index / pageSize) + 1

export function QueueDrawer({ open, onOpenChange }: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { queue, currentIndex, jumpToIndex, removeFromQueue, clearQueue, isPlaying } = usePlayer()
  const [text, setText] = useState('')
  const [page, setPage] = useState(() => pageOf(currentIndex))
  const [confirm, setConfirm] = useState(false)
  const current = useRef<HTMLButtonElement>(null)
  const query = text.trim().toLowerCase()
  // Keep positions in the original queue, including repeated songs.
  const matches = useMemo(() => {
    if (!open) return []
    return queue.flatMap((track, index) =>
      !query || track.title.toLowerCase().includes(query) ||
        track.displayArtist.toLowerCase().includes(query) ? [index] : [],
    )
  }, [open, query, queue])
  const visiblePage = Math.min(page, Math.max(1, Math.ceil(matches.length / pageSize)))
  const start = (visiblePage - 1) * pageSize

  useEffect(() => {
    if (!open) {
      setText('')
      setConfirm(false)
      setPage(pageOf(currentIndex))
    }
  }, [open, currentIndex])

  useEffect(() => {
    if (open && !query && pageOf(currentIndex) === visiblePage) {
      current.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, query, visiblePage, currentIndex])

  return (
    <Drawer open={open} onOpenChange={onOpenChange} position="right">
      <DrawerPopup showCloseButton variant="inset">
        <DrawerHeader>
          <DrawerTitle>播放队列</DrawerTitle>
          <DrawerDescription className="tabular-nums">
            当前第 {currentIndex + 1} 首
            {query ? ` · 匹配 ${matches.length} 首` : matches.length <= pageSize && `，共 ${queue.length} 首`}
          </DrawerDescription>
          <div className="flex items-center gap-2">
            <InputGroup variant="pill">
              <InputGroupAddon align="inline-start"><SearchIcon /></InputGroupAddon>
              <InputGroupInput
                aria-label="搜索队列"
                placeholder="搜索队列"
                type="search"
                value={text}
                onChange={(event) => {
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
                setText('')
                setPage(pageOf(currentIndex))
                current.current?.scrollIntoView({ block: 'center' })
              }}
            >
              <LocateIcon />
            </Button>
          </div>
          <PaginationBar limit={pageSize} onPageChange={setPage} page={visiblePage} total={matches.length} />
        </DrawerHeader>
        <DrawerPanel key={query + ':' + start}>
          {!matches.length && (
            <p className="py-10 text-center text-sm text-muted-foreground">队列中没有匹配的曲目</p>
          )}
          <SegmentedList>
            {matches.slice(start, start + pageSize).map((index) => {
              const item = queue[index]
              const active = index === currentIndex
              return (
                <SegmentedListActionItem
                  key={index + ':' + item.id}
                  aria-current={active ? 'true' : undefined}
                  ref={active ? current : undefined}
                  selected={active}
                  onClick={() => jumpToIndex(index)}
                  className="gap-3 pe-2 [&_.flex-1>span]:w-full [&_button[data-slot=segmented-list-action]]:w-full"
                  icon={<ArtworkImage artworkId={item.artworkId} thumbnail className="size-9 rounded-[10px]" kind="track" />}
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
              )
            })}
          </SegmentedList>
        </DrawerPanel>
        <DrawerFooter className="flex-row items-center justify-end">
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
