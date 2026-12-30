import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { parseLyrics } from '@miusk/lyrics'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Textarea } from '@/components/ui/textarea'
import { saveLyricsFn } from '@/server/catalog.functions'
import type { EditorProps } from './media-dialog'
import { shiftLyrics } from './lyrics-offset'

export function LyricsEditor({ id, media, pending, submit, onDirtyChange }: EditorProps) {
  const save = useServerFn(saveLyricsFn)
  const picker = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(media.lyrics)
  const [shift, setShift] = useState('0')
  const [error, setError] = useState('')
  const [reading, setReading] = useState(false)
  const [restore, setRestore] = useState(false)
  const offset = Number(shift)
  const valid = Number.isInteger(offset) && Math.abs(offset) <= 3600000
  const parsed = useMemo(() => parseLyrics(text), [text])
  const synced = parsed.isSynced
  const content = synced && valid ? shiftLyrics(text, offset) : text
  const dirty = restore || text !== media.lyrics || shift !== '0'
  useLayoutEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])
  const preview = useMemo(() => content === text ? [] : parseLyrics(content).lines.slice(0, 3), [content, text])
  const tooLarge = new TextEncoder().encode(content).length > 1048576
  async function read(file: File) {
    setReading(true)
    try {
      if (file.size > 1048576) return setError('歌词文件不能超过 1 MB')
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (!parseLyrics(raw).isSynced || raw.includes('\0')) return setError('没有找到有效的 LRC 时间戳')
      setText(raw)
      setShift('0')
      setError('')
    } catch {
      setError('无法读取文件，请使用 UTF-8 编码的 LRC')
    } finally {
      setReading(false)
    }
  }
  return (
    <fieldset disabled={pending || reading} className="grid min-w-0 gap-3">
      <input ref={picker} hidden type="file" accept=".lrc" onChange={(e) => {
        const file = e.target.files?.[0]
        if (file) void read(file)
        e.target.value = ''
      }} />
      <div className="flex items-center justify-between">
        <label htmlFor="lyrics-content" className="text-sm">主歌词</label>
        <div className="flex gap-1">
          {media.originalLyrics != null && (
            <Button variant="ghost" size="sm" onClick={() => { setRestore(!restore); setError('') }}>
              {restore ? '取消恢复' : '恢复原歌词'}
            </Button>
          )}
          {!restore && <Button variant="secondary" size="sm" onClick={() => picker.current?.click()}>导入 LRC</Button>}
        </div>
      </div>
      <ScrollArea
        overscrollContain
        scrollbarGutter
        className="relative h-[38dvh] w-full rounded-[14px] border border-transparent bg-secondary text-sm leading-5.5 transition-[border-color,background-color,box-shadow] duration-200 hover:bg-[color-mix(in_srgb,var(--secondary),var(--foreground)_5%)] has-focus-visible:border-primary has-focus-visible:bg-card has-focus-visible:ring-2 has-focus-visible:ring-primary/20 has-disabled:pointer-events-none has-disabled:opacity-50 **:data-[slot=scroll-area-content]:flex **:data-[slot=scroll-area-content]:min-h-full **:data-[slot=scroll-area-content]:flex-col **:data-[slot=scroll-area-viewport]:focus-visible:ring-0 **:data-[slot=scroll-area-viewport]:focus-visible:ring-offset-0"
      >
        <Textarea
          id="lyrics-content"
          unstyled
          className="grid flex-1"
          placeholder="输入歌词或粘贴 LRC"
          readOnly={restore}
          value={restore ? media.originalLyrics ?? '' : text}
          onChange={(e) => { setText(e.target.value); setError('') }}
        />
      </ScrollArea>
      {!restore && synced && (
        <label className="grid grid-cols-[1fr_7rem] items-center gap-2 text-sm">
          时间偏移（毫秒）
          <Input type="number" step={1} value={shift} onChange={(e) => setShift(e.target.value)} />
          <span className="col-span-full text-xs text-muted-foreground">正数提前，负数延后，在当前时间基础上调整。</span>
        </label>
      )}
      {!restore && preview.length > 0 && (
        <ol aria-label="偏移预览" className="text-xs tabular-nums text-muted-foreground">
          {preview.map((line, i) => (
            <li key={i} className="truncate">
              {(parsed.lines[i].timeMs / 1000).toFixed(3)} → {(line.timeMs / 1000).toFixed(3)} 秒 · {line.text}
            </li>
          ))}
        </ol>
      )}
      <p className="text-xs text-muted-foreground">
        {restore ? '恢复扫描到的主歌词，手动版本保留在曲库。' : '保存为曲库主歌词，保留内嵌和外部歌词。'}
      </p>
      {!restore && (error || tooLarge || (synced && !valid)) && (
        <p role="alert" className="text-sm text-destructive">
          {error || (tooLarge ? '歌词不能超过 1 MB' : '请输入 ±3600000 以内的整数毫秒')}
        </p>
      )}
      <Button disabled={pending || reading || (!restore && (tooLarge || !text.trim() || content === media.lyrics || (synced && !valid)))}
        onClick={() => submit(() => save({ data: { id, revision: media.revision, content: restore ? '' : content, restore } }))}>
        {pending ? '保存中…' : restore ? '确认恢复原歌词' : '保存歌词'}
      </Button>
    </fieldset>
  )
}
