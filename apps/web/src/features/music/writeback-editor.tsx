import { useState } from 'react'
import { useServerFn } from '@tanstack/react-start'
import { formatLibraryError } from '@miusk/shared'
import { Button } from '@/components/ui/button'
import { DialogFooter } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { writeTagsFn } from '@/server/catalog.functions'
import type { EditorProps } from './media-dialog'
import { tagLabel } from './track-tags'

export function WritebackEditor({ id, media, pending, submit }: EditorProps) {
  const write = useServerFn(writeTagsFn)
  const [cover, setCover] = useState(false)
  const [lyrics, setLyrics] = useState(false)
  const tags = media.pendingTags.filter(key => key !== 'artworkId' && key !== 'lyrics')
  const fields = media.pendingTags.filter(key =>
    key === 'artworkId' ? cover : key === 'lyrics' ? lyrics : true,
  )
  const blockedReason = media.writebackError ? formatLibraryError(media.writebackError) : ''
  if (!media.pendingTags.length) {
    return <p className="text-sm">没有待写回的标签。自定义字段只保存在曲库。</p>
  }
  return (
    <fieldset disabled={pending} className="grid gap-4 text-sm">
      {tags.length > 0 && <p>将更新{tags.map(tagLabel).join('、')}。</p>}
      {media.pendingTags.includes('artworkId') && (
        <label className="flex items-center justify-between gap-3">
          {media.artworkId ? '用当前封面替换全部内嵌图片' : '移除全部内嵌图片'}
          <Switch checked={cover} onCheckedChange={setCover} />
        </label>
      )}
      {media.pendingTags.includes('lyrics') && (
        <label className="flex items-center justify-between gap-3">
          用主歌词替换全部内嵌歌词
          <Switch checked={lyrics} onCheckedChange={setLyrics} />
        </label>
      )}
      {blockedReason && (
        <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm leading-5 text-destructive">
          {blockedReason}
        </p>
      )}
      <p className="text-xs leading-5 text-muted-foreground">
        仅修改这首歌的音频文件。原文件会备份到同一目录，写回失败时自动尝试恢复。外部图片和 LRC 文件保持不变。
      </p>
      <DialogFooter>
        <Button disabled={pending || !fields.length || Boolean(blockedReason)} onClick={() => submit(() =>
          write({ data: { id, revision: media.revision, fields } }),
        )}>
          {pending ? '写回中…' : '备份并写回'}
        </Button>
      </DialogFooter>
    </fieldset>
  )
}
