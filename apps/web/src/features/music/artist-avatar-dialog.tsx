import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import { formatLibraryError, type ArtistAvatarEdit, type ArtistResponse } from '@miusk/shared'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ButtonGroup, ConnectedButtonGroup, ConnectedButtonGroupItem } from '@/components/ui/button-group'
import {
  Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle,
} from '@/components/ui/dialog'
import { toastManager } from '@/components/ui/toast'
import { getUserInitials } from '@/lib/format'
import { listArtistAvatarCoversFn, saveArtistAvatarFn } from '@/server/catalog.functions'
import { ArtworkImage } from './artwork'

type Choice = { kind: 'upload'; dataUrl: string } | { kind: 'cover'; artworkId: string }

interface ArtistAvatarDialogProps {
  artist: ArtistResponse
  onOpenChange: (open: boolean) => void
  open: boolean
}

export function ArtistAvatarDialog({ artist, onOpenChange, open }: ArtistAvatarDialogProps) {
  const save = useServerFn(saveArtistAvatarFn)
  const listCovers = useServerFn(listArtistAvatarCoversFn)
  const router = useRouter()
  const client = useQueryClient()
  const picker = useRef<HTMLInputElement>(null)
  const [mode, setMode] = useState<'upload' | 'cover'>('cover')
  const [choice, setChoice] = useState<Choice | null>(null)
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const covers = useQuery({
    queryKey: ['artist-avatar-covers', artist.id],
    enabled: open && mode === 'cover',
    retry: false,
    queryFn: async () => {
      const result = await listCovers({ data: { id: artist.id } })
      if (!result.ok) throw new Error(formatLibraryError(result.error))
      return result.data
    },
  })
  const initials = getUserInitials(artist.name.split(/[（(]/)[0], artist.name)

  function close() {
    setMode('cover')
    setChoice(null)
    setError('')
    onOpenChange(false)
  }

  function selectFile(file: File) {
    setChoice(null)
    setError('')
    if (!file.size || file.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png'].includes(file.type)) {
      setError('请选择 8 MB 以内的 JPG 或 PNG 图片')
      return
    }
    setReading(true)
    const reader = new FileReader()
    reader.onloadend = () => setReading(false)
    reader.onload = () => {
      setError('')
      setChoice({ kind: 'upload', dataUrl: String(reader.result) })
    }
    reader.onerror = () => setError('无法读取图片')
    reader.readAsDataURL(file)
  }

  async function submit(payload: ArtistAvatarEdit, successTitle: string) {
    if (saving || reading) return
    setError('')
    setSaving(true)
    try {
      const result = await save({ data: { id: artist.id, ...payload } })
      if (!result.ok) {
        setError(formatLibraryError(result.error))
        return
      }
      close()
      toastManager.add({ type: 'success', title: successTitle })
      void client.invalidateQueries()
      void router.invalidate()
    } catch {
      setError('保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  const dirty = choice !== null
  const busy = saving || reading

  return (
    <Dialog open={open} disablePointerDismissal onOpenChange={(next) => !next && !busy && close()}>
      <DialogPopup className="max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>更换头像</DialogTitle>
          <DialogDescription className="truncate">{artist.name}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-4">
          {choice?.kind === 'upload' ? (
            <img draggable={false}
              alt="新头像"
              className="mx-auto size-32 rounded-full object-cover"
              src={choice.dataUrl}
              onError={() => { setChoice(null); setError('图片损坏，请重新选择') }}
            />
          ) : (
            <ArtworkImage
              artworkId={choice?.kind === 'cover' ? choice.artworkId : artist.artworkId}
              fallbackText={initials}
              className="mx-auto size-32 font-medium text-3xl"
              kind="artist"
              shape="circle"
            />
          )}

          <ConnectedButtonGroup<'upload' | 'cover'>
            aria-label="头像来源"
            className="w-full"
            value={mode}
            disabled={busy}
            onValueChange={(next) => {
              setMode(next)
              setChoice(null)
              setError('')
            }}
          >
            <ConnectedButtonGroupItem value="upload">上传图片</ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem value="cover">选择歌曲封面</ConnectedButtonGroupItem>
          </ConnectedButtonGroup>

          {mode === 'upload' ? (
            <div className="flex flex-col items-center gap-3">
              <input
                hidden
                type="file"
                accept="image/jpeg,image/png"
                ref={picker}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) selectFile(file)
                }}
              />
              <ButtonGroup className="mx-auto">
                <Button type="button" variant="secondary" disabled={busy} loading={reading}
                  onClick={() => picker.current?.click()}>
                  {artist.artworkId || dirty ? '更换图片' : '上传图片'}
                </Button>
                {dirty && (
                  <Button type="button" variant="ghost" disabled={busy} onClick={() => setChoice(null)}>
                    撤销更改
                  </Button>
                )}
              </ButtonGroup>
              <p className="text-muted-foreground text-xs">JPG 或 PNG，最大 8 MB</p>
            </div>
          ) : covers.isPending ? (
            <p role="status" className="text-center text-muted-foreground text-sm">正在加载歌曲封面…</p>
          ) : covers.isError ? (
            <div className="flex flex-col items-start gap-2">
              <Alert variant="error">
                <ErrorIcon aria-hidden="true" />
                <AlertTitle>{covers.error.message}</AlertTitle>
              </Alert>
              <Button type="button" variant="secondary" onClick={() => void covers.refetch()}>重试</Button>
            </div>
          ) : covers.data.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {covers.data.map(({ artworkId, trackTitle }) => (
                <Button
                  type="button"
                  key={artworkId}
                  size="icon-lg"
                  variant="ghost"
                  disabled={busy}
                  aria-label={`选用《${trackTitle}》的封面`}
                  title={trackTitle}
                  aria-pressed={(choice?.kind === 'cover' ? choice.artworkId : artist.artworkId) === artworkId}
                  className="aria-pressed:ring-2 aria-pressed:ring-primary"
                  onClick={() => {
                    setError('')
                    setChoice({ kind: 'cover', artworkId })
                  }}
                >
                  <ArtworkImage artworkId={artworkId} className="size-10 rounded-xl" thumbnail />
                </Button>
              ))}
            </div>
          ) : (
            <p className="text-center text-muted-foreground text-sm">暂无可选的歌曲封面</p>
          )}

          {error && (
            <Alert variant="error">
              <ErrorIcon aria-hidden="true" />
              <AlertTitle>{error}</AlertTitle>
            </Alert>
          )}
        </DialogPanel>
        <DialogFooter className="max-sm:flex-row max-sm:*:flex-1">
          {artist.customArtwork && (
            <Button type="button" variant="ghost" disabled={busy}
              onClick={() => void submit({ reset: true }, '已恢复默认头像')}>
              恢复默认
            </Button>
          )}
          <DialogClose disabled={busy} render={<Button type="button" variant="ghost" />}>
            取消
          </DialogClose>
          <Button type="button" disabled={!dirty || busy} loading={saving}
            onClick={() => void submit(
              choice?.kind === 'upload'
                ? { image: choice.dataUrl.split(',')[1] }
                : { artworkId: choice?.artworkId },
              '头像已更新',
            )}>
            保存
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  )
}
