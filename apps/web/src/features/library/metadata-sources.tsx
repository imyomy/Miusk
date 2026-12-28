import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useServerFn } from '@tanstack/react-start'
import { formatLibraryError, type ProviderSettings } from '@miusk/shared'
import AddIcon from '~icons/material-symbols/add-rounded'
import { PageSection } from '@/components/layout/page-section'
import {
  SegmentedList,
  SegmentedListActionItem,
  SegmentedListItem,
  SegmentedListSwitchItem,
} from '@/components/ui/segmented-list'
import { ConnectedButtonGroup, ConnectedButtonGroupItem } from '@/components/ui/button-group'
import { toastManager } from '@/components/ui/toast'
import { configureProvidersFn, listProvidersFn } from '@/server/scrape.functions'
import { PluginCatalogDialog } from './plugin-catalog-dialog'

export function MetadataSources() {
  const list = useServerFn(listProvidersFn)
  const save = useServerFn(configureProvidersFn)
  const client = useQueryClient()
  const [adding, setAdding] = useState(false)
  const [pending, setPending] = useState(false)
  const query = useQuery({
    queryKey: ['metadata-sources'],
    queryFn: async () => {
      const result = await list({ data: { manage: true } })
      if (!result.ok) throw Error(formatLibraryError(result.error))
      return result.data
    },
  })
  async function update(settings: ProviderSettings) {
    setPending(true)
    try {
      const result = await save({ data: settings })
      if (!result.ok) throw Error(formatLibraryError(result.error))
      client.setQueryData(['metadata-sources'], result.data)
      toastManager.add({ type: 'success', title: '在线来源已更新' })
    } catch (e) {
      toastManager.add({ type: 'error', title: '更新失败', description: (e as Error).message })
    } finally {
      setPending(false)
    }
  }
  if (!query.data) return <p>{query.error?.message ?? '正在读取在线来源…'}</p>
  const {
    sources,
    settings: { enabledIds, defaultId },
  } = query.data
  return (
    <PageSection
      title="在线元数据"
      description={
        sources.length
          ? '默认来源在单曲搜索中优先展示，批量匹配时优先尝试。'
          : '粘贴仓库链接，选择要用于曲目匹配的音乐源。'
      }
    >
      <SegmentedList>
        {sources.map((source) => (
          <SegmentedListSwitchItem
            key={source.id}
            title={source.name}
            description={source.version}
            checked={enabledIds.includes(source.id)}
            disabled={pending}
            onCheckedChange={(enabled) =>
              void update({
                enabledIds: enabled
                  ? [...enabledIds, source.id]
                  : enabledIds.filter((id) => id !== source.id),
                defaultId: !enabled && defaultId === source.id ? null : defaultId,
              })
            }
          />
        ))}
        {!!enabledIds.length && (
          <SegmentedListItem
            title="默认来源"
            trailing={
              <ConnectedButtonGroup<string>
                size="sm"
                aria-label="默认来源"
                disabled={pending}
                value={defaultId ?? 'none'}
                onValueChange={(id) => void update({ enabledIds, defaultId: id === 'none' ? null : id })}
              >
                <ConnectedButtonGroupItem value="none">未指定</ConnectedButtonGroupItem>
                {sources
                  .filter((s) => enabledIds.includes(s.id))
                  .map((s) => (
                    <ConnectedButtonGroupItem key={s.id} value={s.id}>
                      {s.name}
                    </ConnectedButtonGroupItem>
                  ))}
              </ConnectedButtonGroup>
            }
          />
        )}
        <SegmentedListActionItem
          title="从仓库安装插件"
          icon={<AddIcon />}
          disabled={pending}
          onClick={() => setAdding(true)}
        />
      </SegmentedList>
      {adding && <PluginCatalogDialog sources={sources} close={() => setAdding(false)} />}
    </PageSection>
  )
}
