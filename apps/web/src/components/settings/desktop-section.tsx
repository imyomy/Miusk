import { useEffect, useState } from 'react'
import DesktopIcon from '~icons/material-symbols/desktop-windows-outline-rounded'
import AwakeIcon from '~icons/material-symbols/bedtime-off-outline-rounded'
import InfoIcon from '~icons/material-symbols/info-outline-rounded'
import { PageSection } from '@/components/layout/page-section'
import {
  SegmentedList,
  SegmentedListItem,
  SegmentedListSwitchItem,
} from '@/components/ui/segmented-list'
import { toastManager } from '@/components/ui/toast'
import type { DesktopSettings } from '@miusk/shared'
import { getDesktopBridge } from '@/lib/desktop'

export function DesktopSection() {
  const desktop = getDesktopBridge()
  const [settings, setSettings] = useState<DesktopSettings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!desktop) return
    let active = true
    void desktop.settings.get().then(
      (value) => {
        if (active) setSettings(value)
      },
      () => {
        if (active) toastManager.add({ type: 'error', title: '无法读取桌面设置' })
      },
    )
    return () => {
      active = false
    }
  }, [desktop])

  if (!desktop) return null
  const update = async (patch: Partial<DesktopSettings>) => {
    setSaving(true)
    try {
      setSettings(await desktop.settings.update(patch))
    } catch {
      toastManager.add({ type: 'error', title: '无法保存桌面设置' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <PageSection title="桌面应用">
      <SegmentedList>
        <SegmentedListSwitchItem
          icon={<DesktopIcon aria-hidden="true" />}
          title="关闭窗口时最小化到托盘"
          checked={settings?.minimizeToTrayOnClose ?? false}
          disabled={!settings || saving}
          onCheckedChange={(minimizeToTrayOnClose) => void update({ minimizeToTrayOnClose })}
        />
        <SegmentedListSwitchItem
          icon={<AwakeIcon aria-hidden="true" />}
          title="播放时防止系统休眠"
          checked={settings?.preventSleepWhilePlaying ?? false}
          disabled={!settings || saving}
          onCheckedChange={(preventSleepWhilePlaying) => void update({ preventSleepWhilePlaying })}
        />
        <SegmentedListItem
          icon={<InfoIcon aria-hidden="true" />}
          title="版本信息"
          description={`Miusk Desktop v${desktop.appVersion} · Electron ${desktop.electronVersion}`}
        />
      </SegmentedList>
    </PageSection>
  )
}
