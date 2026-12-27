import { useState } from 'react'
import CheckCircleIcon from '~icons/material-symbols/check-circle-outline-rounded'
import ErrorIcon from '~icons/material-symbols/error-outline-rounded'
import InfoIcon from '~icons/material-symbols/info-outline-rounded'
import LibraryMusicIcon from '~icons/material-symbols/library-music-outline-rounded'
import PaletteIcon from '~icons/material-symbols/palette-outline'
import PlaylistPlayIcon from '~icons/material-symbols/playlist-play-rounded'
import SettingsIcon from '~icons/material-symbols/settings-outline-rounded'
import WarningIcon from '~icons/material-symbols/warning-outline-rounded'
import { PageSection } from '@/components/layout/page-section'
import {
  Alert,
  AlertAction,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandCollection,
  CommandDialog,
  CommandDialogPopup,
  CommandDialogTrigger,
  CommandEmpty,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command'
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import {
  Popover,
  PopoverClose,
  PopoverDescription,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  SegmentedList,
  SegmentedListItem,
} from '@/components/ui/segmented-list'
import { toastManager } from '@/components/ui/toast'
import { Tooltip, TooltipPopup, TooltipTrigger } from '@/components/ui/tooltip'

interface DemoCommandItem {
  id: string
  label: string
  shortcut?: string
  icon: typeof LibraryMusicIcon
}

interface DemoCommandGroup {
  id: string
  value: string
  items: DemoCommandItem[]
}

const DEMO_COMMAND_GROUPS: DemoCommandGroup[] = [
  {
    id: 'nav',
    value: '导航',
    items: [
      {
        id: 'libraries',
        label: '前往曲库管理',
        shortcut: 'G L',
        icon: LibraryMusicIcon,
      },
      {
        id: 'playlists',
        label: '查看歌单',
        shortcut: 'G P',
        icon: PlaylistPlayIcon,
      },
    ],
  },
  {
    id: 'prefs',
    value: '偏好设置',
    items: [
      {
        id: 'theme',
        label: '外观与主题',
        shortcut: 'G T',
        icon: PaletteIcon,
      },
      {
        id: 'settings',
        label: '系统设置',
        shortcut: 'G S',
        icon: SettingsIcon,
      },
    ],
  },
]

export function OverlaysDemoSection() {
  const [name, setName] = useState('客厅曲库')
  const [commandOpen, setCommandOpen] = useState(false)
  const [commandQuery, setCommandQuery] = useState('')

  const handleCommandSelect = (item: DemoCommandItem) => {
    setCommandOpen(false)
    setCommandQuery('')
    toastManager.add({ title: `已触发：${item.label}`, type: 'info' })
  }

  return (
    <PageSection
      description="Dialog、AlertDialog、Popover、CommandDialog、Tooltip 与 Alert。Drawer 见上方分段表格。"
      title="弹窗与提示"
    >
      <div className="flex flex-col gap-4">
        <SegmentedList>
          <SegmentedListItem
            description="用于编辑，表单放在标题与操作按钮之间"
            title="弹窗（Dialog）"
            trailing={
              <Dialog>
                <DialogTrigger
                  render={<Button size="sm" type="button" variant="secondary" />}
                >
                  打开弹窗
                </DialogTrigger>
                <DialogPopup>
                  <DialogHeader>
                    <DialogTitle>重命名曲库</DialogTitle>
                    <DialogDescription>
                      只改变显示名称，不移动文件。
                    </DialogDescription>
                  </DialogHeader>
                  <DialogPanel className="flex flex-col gap-4">
                    <Alert variant="error">
                      <ErrorIcon aria-hidden="true" />
                      <AlertDescription>名称已被使用，请换一个。</AlertDescription>
                    </Alert>
                    <Field>
                      <FieldLabel htmlFor="demo-library-name">名称</FieldLabel>
                      <Input
                        id="demo-library-name"
                        onChange={(event) => setName(event.target.value)}
                        value={name}
                      />
                    </Field>
                  </DialogPanel>
                  <DialogFooter>
                    <DialogClose
                      render={<Button type="button" variant="ghost" />}
                    >
                      取消
                    </DialogClose>
                    <DialogClose render={<Button type="button" />}>
                      保存
                    </DialogClose>
                  </DialogFooter>
                </DialogPopup>
              </Dialog>
            }
          />
          <SegmentedListItem
            description="只用于无法挽回的操作"
            title="确认框（AlertDialog）"
            trailing={
              <AlertDialog>
                <AlertDialogTrigger
                  render={
                    <Button
                      size="sm"
                      type="button"
                      variant="destructive-outline"
                    />
                  }
                >
                  打开确认框
                </AlertDialogTrigger>
                <AlertDialogPopup>
                  <AlertDialogHeader>
                    <AlertDialogTitle>删除曲库？</AlertDialogTitle>
                    <AlertDialogDescription>
                      扫描记录和歌单引用会一并删除，无法撤销。音乐文件不受影响。
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogClose
                      render={<Button type="button" variant="ghost" />}
                    >
                      取消
                    </AlertDialogClose>
                    <AlertDialogClose
                      render={<Button type="button" variant="destructive" />}
                    >
                      删除
                    </AlertDialogClose>
                  </AlertDialogFooter>
                </AlertDialogPopup>
              </AlertDialog>
            }
          />
          <SegmentedListItem
            description="就近展开的小面板，用于轻量说明或快捷控件"
            title="浮层卡片（Popover）"
            trailing={
              <Popover>
                <PopoverTrigger
                  render={<Button size="sm" type="button" variant="secondary" />}
                >
                  打开浮层
                </PopoverTrigger>
                <PopoverPopup align="end" className="w-72">
                  <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1">
                      <PopoverTitle className="text-base">
                        转码说明
                      </PopoverTitle>
                      <PopoverDescription>
                        客户端按需请求 Opus 或 MP3 时实时转码，原文件不会被修改。
                      </PopoverDescription>
                    </div>
                    <div className="flex justify-end">
                      <PopoverClose
                        render={<Button size="xs" type="button" variant="ghost" />}
                      >
                        知道了
                      </PopoverClose>
                    </div>
                  </div>
                </PopoverPopup>
              </Popover>
            }
          />
          <SegmentedListItem
            description="支持关键词过滤与键盘上下选择的命令面板"
            title="命令面板（CommandDialog）"
            trailing={
              <CommandDialog onOpenChange={setCommandOpen} open={commandOpen}>
                <CommandDialogTrigger
                  render={<Button size="sm" type="button" variant="secondary" />}
                >
                  <span className="inline-flex items-center gap-2">
                    打开命令面板
                    <Kbd className="h-4.5 px-1 text-[10px]">⌘K</Kbd>
                  </span>
                </CommandDialogTrigger>
                <CommandDialogPopup>
                  <Command
                    items={DEMO_COMMAND_GROUPS}
                    itemToStringValue={(item) =>
                      typeof item === 'object' && item !== null && 'label' in item
                        ? String((item as DemoCommandItem).label)
                        : ''
                    }
                    onValueChange={(nextValue, eventDetails) => {
                      if (eventDetails.reason === 'item-press') return
                      setCommandQuery(nextValue)
                    }}
                    value={commandQuery}
                  >
                    <CommandInput
                      aria-label="搜索命令示例"
                      clearProps={{ 'aria-label': '清空搜索' }}
                      placeholder="输入关键词筛选命令…"
                      showClear
                    />
                    <CommandPanel className="flex flex-col">
                      <CommandEmpty>未找到匹配的命令</CommandEmpty>
                      <CommandList>
                        {(group: DemoCommandGroup, index: number) => (
                          <div key={group.id}>
                            {index > 0 && <CommandSeparator />}
                            <CommandGroup items={group.items}>
                              <CommandGroupLabel>{group.value}</CommandGroupLabel>
                              <CommandCollection>
                                {(item: DemoCommandItem) => {
                                  const Icon = item.icon
                                  return (
                                    <CommandItem
                                      key={item.id}
                                      onClick={() => handleCommandSelect(item)}
                                      value={item}
                                    >
                                      <Icon aria-hidden="true" />
                                      <span className="truncate">
                                        {item.label}
                                      </span>
                                      {item.shortcut && (
                                        <CommandShortcut>
                                          {item.shortcut}
                                        </CommandShortcut>
                                      )}
                                    </CommandItem>
                                  )
                                }}
                              </CommandCollection>
                            </CommandGroup>
                          </div>
                        )}
                      </CommandList>
                    </CommandPanel>
                    <CommandFooter>
                      <div className="flex items-center gap-3">
                        <span className="flex items-center gap-1">
                          <Kbd>↑</Kbd>
                          <Kbd>↓</Kbd>
                          <span className="ms-0.5">选择</span>
                        </span>
                        <span className="flex items-center gap-1">
                          <Kbd>↵</Kbd>
                          <span className="ms-0.5">执行</span>
                        </span>
                      </div>
                      <span className="flex items-center gap-1">
                        <Kbd>Esc</Kbd>
                        <span className="ms-0.5">关闭</span>
                      </span>
                    </CommandFooter>
                  </Command>
                </CommandDialogPopup>
              </CommandDialog>
            }
          />
          <SegmentedListItem
            description="只补充图标按钮的名称"
            title="悬浮提示（Tooltip）"
            trailing={
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      aria-label="曲库信息"
                      size="icon-sm"
                      type="button"
                      variant="secondary"
                    />
                  }
                >
                  <InfoIcon aria-hidden="true" />
                </TooltipTrigger>
                <TooltipPopup>曲库信息</TooltipPopup>
              </Tooltip>
            }
          />
        </SegmentedList>

        <div className="flex flex-col gap-2">
          <Alert variant="default">
            <InfoIcon aria-hidden="true" />
            <AlertDescription>
              默认提示：用于无需强调状态的常驻说明。
            </AlertDescription>
          </Alert>
          <Alert variant="success">
            <CheckCircleIcon aria-hidden="true" />
            <AlertDescription>索引重建完成，共收录 1,284 首曲目。</AlertDescription>
          </Alert>
          <Alert variant="error">
            <ErrorIcon aria-hidden="true" />
            <AlertTitle>登录失败</AlertTitle>
            <AlertDescription>用户名或密码不正确。</AlertDescription>
          </Alert>
          <Alert variant="warning">
            <WarningIcon aria-hidden="true" />
            <AlertDescription>服务暂不可达，稍后会自动重试。</AlertDescription>
            <AlertAction>
              <Button
                onClick={() =>
                  toastManager.add({ title: '已触发重试', type: 'info' })
                }
                size="xs"
                type="button"
                variant="ghost"
              >
                重试
              </Button>
            </AlertAction>
          </Alert>
          <Alert variant="info">
            <InfoIcon aria-hidden="true" />
            <AlertDescription>密钥只显示一次，离开后无法再次查看。</AlertDescription>
          </Alert>
        </div>
      </div>
    </PageSection>
  )
}
