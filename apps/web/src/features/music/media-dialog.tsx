import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { WritebackEditor } from './writeback-editor'
import { LyricsEditor } from './lyrics-editor'
import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { formatLibraryError, type TrackMedia, type TrackResponse } from '@miusk/shared'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import {
  Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle,
} from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { toastManager } from '@/components/ui/toast'
import { useEditorGuard } from '@/hooks/use-editor-guard'
import { loadMediaFn, saveCoverFn, type writeTagsFn } from '@/server/catalog.functions'
import { ArtworkImage } from './artwork'

export type MediaSelection = { track: TrackResponse; mode: 'cover' | 'lyrics' | 'writeback' }

export type EditorProps = {
  id: string
  media: TrackMedia
  pending: boolean
  submit: (save: () => ReturnType<typeof saveCoverFn | typeof writeTagsFn>) => void
  onDirtyChange?: (dirty: boolean) => void
}

export function MediaDialog({ track, close, mode }: MediaSelection & { close: () => void }) {
  const Editor = { cover: CoverEditor, lyrics: LyricsEditor, writeback: WritebackEditor }[mode]
  const title = { cover: '管理封面', lyrics: '编辑歌词', writeback: '写回文件' }[mode]
  const load = useServerFn(loadMediaFn)
  const router = useRouter()
  const client = useQueryClient()
  const [pending, setPending] = useState(false)
  const [dirty, setDirty] = useState(false)
  const guard = useEditorGuard(close, pending, mode === 'lyrics' && dirty)
  const [error, setError] = useState('')
  const [blocked, setBlocked] = useState(false)
  const query = useQuery({
    queryKey: ['track-media', track.id],
    queryFn: async () => {
      const result = await load({ data: { id: track.id } })
      if (!result.ok) throw new Error(formatLibraryError(result.error))
      return result.data
    },
    retry: false, gcTime: 0, staleTime: Infinity,
  })
  const submit: EditorProps['submit'] = async (save) => {
    if (pending) return
    setError('')
    setPending(true)
    try {
      const result = await save()
      if (!result.ok) {
        if (mode === 'writeback' && ['TAG_RECOVERY_REQUIRED', 'TAG_READ_ONLY', 'TAG_FILE_CHANGED', 'METADATA_VERSION_CONFLICT'].includes(result.error.code)) {
          setBlocked(true)
          void client.invalidateQueries({ queryKey: ['track-detail'] })
        }
        return setError(formatLibraryError(result.error))
      }
      guard.finish()
      toastManager.add('backup' in result.data
        ? { type: 'success', title: '标签已写回', description: '同目录备份 ' + result.data.backup }
        : { type: 'success', title: mode === 'cover' ? '封面已保存到曲库' : '歌词已保存到曲库' })
      void client.invalidateQueries()
      void router.invalidate()
    } catch {
      setError(mode === 'writeback' ? '未能确认写回结果，请重新打开核对文件状态' : '保存失败，请重试')
      if (mode === 'writeback') setBlocked(true)
    } finally {
      setPending(false)
    }
  }
  return (
    <>
    <Dialog open disablePointerDismissal onOpenChange={(open) => {
      if (open) return
      if (mode === 'lyrics') void guard.cancel()
      else if (!pending) close()
    }}>
      <DialogPopup className="max-w-md" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="truncate">{track.title} · {track.displayArtist}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {blocked ? null : mode === 'writeback' && query.data?.writebackStatus === 'READ_ONLY' ? (
            <p className="text-sm">当前曲库为只读，无法写回文件。</p>
          ) : mode === 'writeback' && !/\.(flac|mp3|wav|wave)$/i.test(track.relativePath) ? (
            <p className="text-sm">目前支持写回标准 FLAC、MP3 和 RIFF WAV 文件。</p>
          ) : query.data ? (
            <Editor id={track.id} media={query.data} pending={pending} submit={submit} onDirtyChange={mode === 'lyrics' ? setDirty : undefined} />
          ) : query.error ? (
            <Button onClick={() => void query.refetch()}>重试</Button>
          ) : '加载中…'}
          {(error || query.error) && (
            <Alert variant="error" className="mt-3">
              <ErrorIcon aria-hidden="true" />
              <AlertTitle>{error || query.error?.message}</AlertTitle>
            </Alert>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
    {guard.prompt}
    </>
  )
}

function CoverEditor({ id, media, pending, submit }: EditorProps) {
  const save = useServerFn(saveCoverFn)
  const picker = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>()
  const [album, setAlbum] = useState(false)
  const [error, setError] = useState('')
  const count = Object.keys(media.albumRevisions).length
  const [reading, setReading] = useState(false)
  const useCurrent = album && !!media.artworkId && preview === undefined && !error
  function select(file: File) {
    setPreview(undefined)
    if (!file.size || file.size > 8388608 || !['image/jpeg', 'image/png'].includes(file.type)) {
      return setError('请选择 8 MB 以内的 JPG 或 PNG 图片')
    }
    setReading(true)
    const reader = new FileReader()
    reader.onloadend = () => setReading(false)
    reader.onload = () => {
      setError('')
      setPreview(String(reader.result))
    }
    reader.onerror = () => setError('无法读取图片')
    reader.readAsDataURL(file)
  }
  return (
    <fieldset disabled={pending || reading} className="grid min-w-0 gap-4">
      {preview ? (
        <img draggable={false} className="mx-auto size-48 rounded-xl object-contain" alt="新封面" src={preview}
          onError={() => { setPreview(undefined); setError('图片损坏，请重新选择') }} />
      ) : (
        <ArtworkImage artworkId={preview === null ? null : media.artworkId} className="mx-auto size-48" />
      )}
      <input hidden type="file" accept="image/jpeg,image/png" ref={picker} onChange={(e) => {
        const file = e.target.files?.[0]
        if (file) select(file)
        e.target.value = ''
      }} />
      <ButtonGroup className="mx-auto">
        <Button variant="secondary" onClick={() => picker.current?.click()}>
          {media.artworkId || preview ? '替换封面' : '上传封面'}
        </Button>
        {(media.artworkId || preview || album) && (
          <Button variant="ghost" onClick={() => { setPreview(null); setError('') }}>移除封面</Button>
        )}
      </ButtonGroup>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {count > 1 && (
        <label className="flex items-center justify-between text-sm">
          应用到整张专辑（{count} 首）
          <Switch checked={album} onCheckedChange={setAlbum} />
        </label>
      )}
      <p className="text-xs text-muted-foreground">仅更新曲库并锁定封面，可在编辑标签中恢复文件封面。</p>
      <DialogFooter>
        <Button disabled={pending || reading || (!useCurrent && preview === undefined) || (!album && !media.artworkId && !preview)}
          onClick={() => submit(() => save({ data: {
            id, revision: media.revision, albumRevisions: album ? media.albumRevisions : undefined,
            useCurrent, remove: preview === null, image: preview?.split(',')[1],
          } }))}>
          {pending ? '保存中…' : useCurrent ? '应用当前封面到整张专辑' : preview === null ? (album ? '移除整张专辑封面' : '确认移除') : '保存'}
        </Button>
      </DialogFooter>
    </fieldset>
  )
}
