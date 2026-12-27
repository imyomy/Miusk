import { useState } from 'react'
import KeyboardIcon from '~icons/material-symbols/keyboard-outline-rounded'
import NavigationIcon from '~icons/material-symbols/near-me-outline-rounded'
import { SidebarPanelIcon } from '@/components/icons'
import { PageSection } from '@/components/layout/page-section'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  SegmentedList,
  SegmentedListItem,
  SegmentedListSwitchItem,
} from '@/components/ui/segmented-list'
import { Separator } from '@/components/ui/separator'
import { useSidebar } from '@/components/ui/sidebar'

export function PageSectionDemoSection() {
  const [showDescription, setShowDescription] = useState(true)

  return (
    <PageSection
      description="PageSection：宽屏左 1 份标题、右 3 份内容横向铺满；窄屏折叠为单栏。"
      title="页面分区"
    >
      <SegmentedList>
        <SegmentedListSwitchItem
          checked={showDescription}
          description="切换下方预览中左侧说明文字的显示"
          onCheckedChange={setShowDescription}
          title="显示分区说明"
        />
      </SegmentedList>

      <div className="mt-4 rounded-[20px] bg-card p-5">
        <PageSection
          description={
            showDescription
              ? '左侧标题与说明自动对齐，右侧内容占满剩余空间。'
              : undefined
          }
          title="示例分区"
        >
          <div className="flex flex-col gap-2 rounded-2xl bg-background p-4 text-sm">
            <span className="font-medium">右栏内容区（3fr）</span>
            <span className="text-muted-foreground text-xs">
              宽屏下与左栏（1fr）保持 1:3 比例并横向铺满容器，窄屏自动堆叠。
            </span>
          </div>
        </PageSection>
      </div>
    </PageSection>
  )
}

export function SidebarDemoSection() {
  const { state, isMobile, toggleSidebar } = useSidebar()

  return (
    <PageSection
      description="Sidebar：本页左侧即实时运行自维护侧边栏，含图标折叠、原地不位移切换按钮与选中胶囊高亮。"
      title="侧边栏"
    >
      <SegmentedList>
        <SegmentedListItem
          description={
            isMobile
              ? '当前为移动端抽屉模式'
              : '点击按钮或侧栏左上角触发器切换'
          }
          icon={<SidebarPanelIcon open={state === 'expanded'} />}
          title="展开 / 折叠状态"
          trailing={
            <>
              <span className="text-muted-foreground text-xs">
                {state === 'expanded' ? '已展开' : '图标栏'}
              </span>
              <Button
                onClick={toggleSidebar}
                size="sm"
                type="button"
                variant="secondary"
              >
                {state === 'expanded' ? '折叠侧边栏' : '展开侧边栏'}
              </Button>
            </>
          }
        />

        <SegmentedListItem
          description="任意位置按下快捷键切换侧边栏"
          icon={<KeyboardIcon aria-hidden="true" />}
          title="键盘快捷键"
          trailing={<Kbd>⌘B / Ctrl+B</Kbd>}
        />

        <SegmentedListItem
          description="左侧目录项在滚动时自动同步高亮（bg-selected），折叠为图标栏后悬停显示 Tooltip。"
          icon={<NavigationIcon aria-hidden="true" />}
          title="导航交互要点"
        />
      </SegmentedList>
    </PageSection>
  )
}

const SCROLL_DEMO_TRACKS = [
  '01 · 凌晨三点的电车',
  '02 · 潮汐与玻璃窗',
  '03 · 旧书店风扇',
  '04 · 雨后站台',
  '05 · 琥珀色路灯',
  '06 · 长镜头',
  '07 · 未发送的语音',
  '08 · 海平面以下',
]

export function ScrollAndSeparatorDemoSection() {
  return (
    <PageSection
      description="ScrollArea：支持边缘渐隐（scrollFade）与自动隐藏滚动条；Separator：用于顶栏或工具区内的轻量分隔。"
      title="滚动区域与分隔线"
    >
      <div className="flex flex-col gap-0.5">
        <div className="rounded-[4px] bg-card px-5 py-4 first:rounded-t-[20px] last:rounded-b-[20px]">
          <div className="mb-3 font-medium text-muted-foreground text-xs">
            滚动区域（ScrollArea · scrollFade）
          </div>
          <ScrollArea className="h-44 rounded-2xl bg-background" scrollFade>
            <ul className="flex flex-col gap-0.5 p-2">
              {SCROLL_DEMO_TRACKS.map((title) => (
                <li
                  className="rounded-xl px-3 py-2 text-sm hover:bg-accent"
                  key={title}
                >
                  {title}
                </li>
              ))}
            </ul>
          </ScrollArea>
        </div>

        <div className="rounded-[4px] bg-card px-5 py-4 first:rounded-t-[20px] last:rounded-b-[20px]">
          <div className="mb-3 font-medium text-muted-foreground text-xs">
            分隔线（Separator · horizontal / vertical）
          </div>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2 text-sm">
              <span>上方内容</span>
              <Separator />
              <span className="text-muted-foreground">下方内容</span>
            </div>

            <div className="flex h-6 items-center gap-3 text-sm">
              <span>FLAC</span>
              <Separator orientation="vertical" />
              <span>24-bit</span>
              <Separator orientation="vertical" />
              <span>96 kHz</span>
            </div>
          </div>
        </div>
      </div>
    </PageSection>
  )
}
