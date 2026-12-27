import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useServerFn } from '@tanstack/react-start'
import { formatLibraryError, type MetadataProvider, type PluginCatalogPreview } from '@miusk/shared'
import AlertCircleIcon from '~icons/material-symbols/error-outline-rounded'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { SegmentedList, SegmentedListSwitchItem } from '@/components/ui/segmented-list'
import { toastManager } from '@/components/ui/toast'
import { installPluginsFn, readPluginCatalogFn } from '@/server/scrape.functions'

export function PluginCatalogDialog({
  sources,
  close,
}: {
  sources: MetadataProvider[]
  close: () => void
}) {
  const read = useServerFn(readPluginCatalogFn)
  const install = useServerFn(installPluginsFn)
  const client = useQueryClient()
  const [url, setUrl] = useState('')
  const [catalog, setCatalog] = useState<PluginCatalogPreview>()
  const [ids, setIds] = useState<string[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function submit() {
    setPending(true)
    setError('')
    try {
      if (!catalog) {
        const result = await read({ data: { url } })
        if (!result.ok) throw Error(formatLibraryError(result.error))
        setCatalog(result.data)
        return
      }
      const result = await install({ data: { catalogId: catalog.catalogId, ids } })
      if (!result.ok) {
        if (result.error.code === 'SCRAPE_EXPIRED') {
          setCatalog(undefined)
          setIds([])
          throw Error('目录已过期，请重新读取')
        }
        throw Error(formatLibraryError(result.error))
      }
      client.setQueryData(['metadata-sources'], result.data)
      toastManager.add({ type: 'success', title: `已安装 ${ids.length} 个插件` })
      close()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close()
      }}
    >
      <DialogPopup showCloseButton={!pending}>
        <DialogHeader>
          <DialogTitle>从仓库安装插件</DialogTitle>
          <DialogDescription>
            {catalog
              ? '新插件安装后自动启用。重新安装会替换当前版本并保留设置。'
              : '使用发布者提供的 catalog.json 链接。'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault()
            if (!pending && (catalog ? ids.length : url.trim())) void submit()
          }}
        >
          <DialogPanel className="flex flex-col gap-4">
            <Field>
              <FieldLabel htmlFor="catalog-url">仓库链接</FieldLabel>
              <Input
                id="catalog-url"
                placeholder="https://…/catalog.json"
                autoComplete="off"
                maxLength={2048}
                disabled={pending}
                value={url}
                onChange={(event) => {
                  setUrl(event.target.value)
                  setCatalog(undefined)
                  setIds([])
                  setError('')
                }}
              />
            </Field>
            {catalog && (
              <SegmentedList>
                {catalog.plugins.map((plugin) => {
                  const current = sources.find((source) => source.id === plugin.id)
                  return (
                    <SegmentedListSwitchItem
                      key={plugin.id}
                      title={plugin.name}
                      description={
                        <>
                          {plugin.version}
                          {current &&
                            (current.version === plugin.version
                              ? ' · 已安装'
                              : ` · 已安装 ${current.version}`)}
                          <span className="block break-words">可访问 {plugin.hosts.join('、')}</span>
                        </>
                      }
                      checked={ids.includes(plugin.id)}
                      disabled={pending}
                      onCheckedChange={(checked) =>
                        setIds((prev) =>
                          checked ? [...prev, plugin.id] : prev.filter((id) => id !== plugin.id),
                        )
                      }
                    />
                  )
                })}
              </SegmentedList>
            )}
            {error && (
              <Alert variant="error">
                <AlertCircleIcon aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={pending} onClick={close}>
              取消
            </Button>
            <Button type="submit" disabled={catalog ? !ids.length : !url.trim()} loading={pending}>
              {catalog ? '安装所选插件' : '读取仓库'}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  )
}
