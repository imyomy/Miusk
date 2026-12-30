import { useEffect, useLayoutEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useTaskLayer } from '@/hooks/task-history'
import { useEditorGuard } from '@/hooks/use-editor-guard'
import { formatLibraryError, type EntityProfile, type ProfileEdit } from '@miusk/shared'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { toastManager } from '@/components/ui/toast'
import { loadProfileFn, saveProfileFn } from '@/server/catalog.functions'

type Target = { kind: 'albums' | 'artists'; id: string; mbid?: string | null }

const labels: Record<string, string> = {
  title: '专辑名称', sortTitle: '排序名称', releaseDate: '发行日期',
  name: '艺术家姓名', aliases: '别名（每行一个）', biography: '简介',
}

export function EditProfileButton(target: Target) {
  const key = `${target.kind}:${target.id}`
  const [openLayer, setOpenLayer] = useTaskLayer<string>('profile')
  const open = openLayer === key
  return (
    <>
      <Button variant="secondary" onClick={() => setOpenLayer(key)}>编辑资料</Button>
      {open && <ProfileDialog {...target} close={() => setOpenLayer(null)} />}
    </>
  )
}

function ProfileDialog({ kind, id, mbid, close }: Target & { close: () => void }) {
  const load = useServerFn(loadProfileFn)
  const [pending, setPending] = useState(false)
  const [dirty, setDirty] = useState(false)
  const guard = useEditorGuard(close, pending, dirty)
  const query = useQuery({
    queryKey: ['entity-profile', kind, id],
    queryFn: async () => {
      const result = await load({ data: { kind, id } })
      if (!result.ok) throw new Error(formatLibraryError(result.error))
      return result.data
    },
    gcTime: 0, staleTime: Infinity, retry: false,
  })
  return (
    <>
    <Dialog open disablePointerDismissal onOpenChange={open => !open && void guard.cancel()}>
      <DialogPopup className="max-w-md" showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>{kind === 'albums' ? '编辑专辑资料' : '编辑艺术家资料'}</DialogTitle>
          <DialogDescription>仅保存到曲库。修改的字段会锁定，恢复原值后解锁。</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {query.data ? (
            <ProfileForm key={query.data.preview + query.data.revision} profile={query.data} target={{ kind, id, mbid }}
              pending={pending} setPending={setPending} close={guard.finish} onDirtyChange={setDirty} reload={() => void query.refetch()} />
          ) : query.error ? (
            <p role="alert">{query.error.message} <Button onClick={() => void query.refetch()}>重试</Button></p>
          ) : '加载中…'}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
    {guard.prompt}
    </>
  )
}

function ProfileForm({ profile, target, pending, setPending, close, onDirtyChange, reload }: {
  profile: EntityProfile; target: Target; pending: boolean; setPending: (value: boolean) => void
  close: () => void; onDirtyChange: (dirty: boolean) => void; reload: () => void
}) {
  const save = useServerFn(saveProfileFn)
  const client = useQueryClient()
  const router = useRouter()
  const [draft, setDraft] = useState(profile.values)
  const [restore, setRestore] = useState<string[]>([])
  const [error, setError] = useState('')
  const [conflict, setConflict] = useState(false)
  const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) =>
    !restore.includes(key) && value !== profile.values[key],
  ))
  const edit: ProfileEdit = { revision: profile.revision, preview: profile.preview, changes, restore }
  const dirty = restore.length > 0 || Object.keys(changes).length > 0
  useLayoutEffect(() => {
    onDirtyChange(dirty)
  }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])
  async function submit() {
    setPending(true)
    setError('')
    try {
      const result = await save({ data: { kind: target.kind, id: target.id, ...edit } })
      if (!result.ok) {
        setConflict(result.error.code === 'METADATA_VERSION_CONFLICT')
        return setError(formatLibraryError(result.error))
      }
      close()
      toastManager.add({ type: 'success', title: '资料已保存到曲库' })
      void client.invalidateQueries()
      void router.invalidate()
    } catch {
      setError('保存失败，请重试')
    } finally {
      setPending(false)
    }
  }
  return (
    <fieldset disabled={pending} className="grid gap-4 text-sm">
      {Object.keys(profile.values).map(key => {
        const restoring = restore.includes(key)
        const props = {
          id: 'profile-' + key, value: restoring ? profile.originals[key] : draft[key],
          disabled: restoring, maxLength: key === 'name' ? 255 : key === 'biography' ? 16384 : key === 'aliases' ? 8191 : 512,
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
            setDraft({ ...draft, [key]: e.target.value }),
        }
        return (
          <div key={key} className="grid gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor={props.id}>{labels[key]}</label>
              {profile.lockedFields.includes(key) && (
                <Button variant="ghost" size="sm" onClick={() =>
                  setRestore(restoring ? restore.filter(field => field !== key) : [...restore, key])}>
                  {restoring ? '撤销恢复' : '已锁定 · 恢复原值'}
                </Button>
              )}
            </div>
            {key === 'aliases' || key === 'biography'
              ? <Textarea {...props} rows={key === 'aliases' ? 2 : 4} />
              : <Input {...props} placeholder={key === 'releaseDate' ? 'YYYY、YYYY-MM 或 YYYY-MM-DD' : undefined} />}
          </div>
        )
      })}
      <details>
        <summary className="cursor-pointer">关联 {profile.trackCount} 首曲目，标签和文件保持不变</summary>
        {target.mbid && <p className="mt-2 break-all text-xs text-muted-foreground">MusicBrainz · {target.mbid}</p>}
        <ol className="mt-2 max-h-36 overflow-y-auto text-muted-foreground">
          {profile.tracks.map(track => (
            <li key={track.id} className="truncate">
              {target.kind === 'albums' && `CD ${track.disc} · `}{track.title} · {track.artist}
            </li>
          ))}
          {profile.trackCount > profile.tracks.length && <li>仅显示前 {profile.tracks.length} 首</li>}
        </ol>
      </details>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <DialogFooter>
        {conflict ? <Button onClick={reload}>重新加载</Button> : (
          <Button disabled={pending || (!restore.length && !Object.keys(changes).length)} onClick={submit}>
            {pending ? '保存中…' : '保存到曲库'}
          </Button>
        )}
      </DialogFooter>
    </fieldset>
  )
}
