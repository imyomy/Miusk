import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import GridIcon from '~icons/material-symbols/grid-view-outline-rounded'
import HeartIcon from '~icons/material-symbols/favorite-outline-rounded'
import ListIcon from '~icons/material-symbols/format-list-bulleted-rounded'
import PauseIcon from '~icons/material-symbols/pause-rounded'
import PlayIcon from '~icons/material-symbols/play-arrow-rounded'
import PlusIcon from '~icons/material-symbols/add-rounded'
import SkipBackIcon from '~icons/material-symbols/skip-previous-rounded'
import SkipForwardIcon from '~icons/material-symbols/skip-next-rounded'
import SparklesIcon from '~icons/material-symbols/auto-awesome-outline-rounded'
import Trash2Icon from '~icons/material-symbols/delete-outline-rounded'
import ClockIcon from '~icons/material-symbols/schedule-outline-rounded'
import { SettingsIcon } from '@/components/icons'
import { PageSection } from '@/components/layout/page-section'
import { Button } from '@/components/ui/button'
import {
  ButtonGroup,
  ConnectedButtonGroup,
  ConnectedButtonGroupItem,
} from '@/components/ui/button-group'
import { Checkbox } from '@/components/ui/checkbox'
import { Slider, SliderValue } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'

function DemoPanel({
  title,
  meta,
  children,
}: {
  title: string
  meta?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="rounded-[4px] bg-card px-5 py-4 first:rounded-t-[20px] last:rounded-b-[20px]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-muted-foreground text-xs">
          {title}
        </span>
        {meta && <span className="text-muted-foreground text-xs">{meta}</span>}
      </div>
      {children}
    </div>
  )
}

const VIEW_LABELS: Record<ViewMode, string> = {
  list: '列表',
  grid: '网格',
  timeline: '时间轴',
}

type ViewMode = 'list' | 'grid' | 'timeline'
type QualityFilter = 'all' | 'lossless' | 'hires' | 'archived'

export function ButtonDemoSection() {
  const [lastClicked, setLastClicked] = useState<string>('尚未点击')
  const [simLoading, setSimLoading] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    }
  }, [])

  const triggerLoading = () => {
    if (simLoading) return
    setSimLoading(true)
    setLastClicked('模拟加载')
    timerRef.current = window.setTimeout(() => {
      setSimLoading(false)
      timerRef.current = null
    }, 1500)
  }

  return (
    <PageSection
      description="Button：全圆角胶囊形态，按压时圆角弹性收小，支持加载态与多种语义变体。"
      title="按钮"
    >
      <div className="flex flex-col gap-0.5">
        <DemoPanel meta={`最近点击：${lastClicked}`} title="变体（Variants）">
          <div className="flex flex-wrap items-center gap-2.5">
            <Button
              onClick={() => setLastClicked('主按钮')}
              type="button"
              variant="default"
            >
              <SparklesIcon aria-hidden="true" />
              主按钮
            </Button>
            <Button
              onClick={() => setLastClicked('次要按钮')}
              type="button"
              variant="secondary"
            >
              次要按钮
            </Button>
            <Button
              onClick={() => setLastClicked('描边按钮')}
              type="button"
              variant="outline"
            >
              描边按钮
            </Button>
            <Button
              onClick={() => setLastClicked('幽灵按钮')}
              type="button"
              variant="ghost"
            >
              幽灵按钮
            </Button>
            <Button
              onClick={() => setLastClicked('危险操作')}
              type="button"
              variant="destructive"
            >
              <Trash2Icon aria-hidden="true" />
              危险操作
            </Button>
            <Button
              onClick={() => setLastClicked('轻量危险')}
              type="button"
              variant="destructive-outline"
            >
              轻量危险
            </Button>
            <Button
              onClick={() => setLastClicked('链接按钮')}
              type="button"
              variant="link"
            >
              链接按钮
            </Button>
          </div>
        </DemoPanel>

        <DemoPanel title="文字尺寸（Sizes）">
          <div className="flex flex-wrap items-center gap-2.5">
            <Button size="xs" type="button" variant="secondary">
              <PlusIcon aria-hidden="true" />
              xs · 28px
            </Button>
            <Button size="sm" type="button" variant="secondary">
              <PlusIcon aria-hidden="true" />
              sm · 32px
            </Button>
            <Button size="default" type="button">
              <PlusIcon aria-hidden="true" />
              default · 40px
            </Button>
            <Button size="lg" type="button" variant="secondary">
              <PlusIcon aria-hidden="true" />
              lg · 44px
            </Button>
            <Button size="xl" type="button" variant="secondary">
              <PlusIcon aria-hidden="true" />
              xl · 52px
            </Button>
          </div>
        </DemoPanel>

        <DemoPanel title="图标尺寸（Icon Sizes）">
          <div className="flex flex-wrap items-center gap-3">
            <Button
              aria-label="新增（超小）"
              size="icon-xs"
              type="button"
              variant="secondary"
            >
              <PlusIcon aria-hidden="true" />
            </Button>
            <Button
              aria-label="收藏（小）"
              size="icon-sm"
              type="button"
              variant="secondary"
            >
              <HeartIcon aria-hidden="true" />
            </Button>
            <Button aria-label="新增（默认）" size="icon" type="button">
              <PlusIcon aria-hidden="true" />
            </Button>
            <Button
              aria-label="设置（大）"
              size="icon-lg"
              type="button"
              variant="secondary"
            >
              <SettingsIcon aria-hidden="true" />
            </Button>
            <Button
              aria-label="收藏（超大）"
              size="icon-xl"
              type="button"
              variant="secondary"
            >
              <HeartIcon aria-hidden="true" />
            </Button>
          </div>
        </DemoPanel>

        <DemoPanel title="加载与禁用状态（States）">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                loading={simLoading}
                onClick={triggerLoading}
                type="button"
              >
                点击触发加载（1.5s）
              </Button>
              <Button loading type="button" variant="default">
                保存中
              </Button>
              <Button loading type="button" variant="secondary">
                同步中
              </Button>
              <Button loading type="button" variant="destructive">
                删除中
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button disabled type="button" variant="default">
                已禁用
              </Button>
              <Button disabled type="button" variant="secondary">
                已禁用
              </Button>
              <Button disabled type="button" variant="outline">
                已禁用
              </Button>
              <Button disabled type="button" variant="destructive-outline">
                已禁用
              </Button>
            </div>
          </div>
        </DemoPanel>
      </div>
    </PageSection>
  )
}

export function ButtonGroupDemoSection() {
  const [viewMode, setViewMode] = useState<ViewMode>('list')
  const [quality, setQuality] = useState<QualityFilter>('all')
  const [isPlaying, setIsPlaying] = useState(false)

  return (
    <PageSection
      description="ButtonGroup 按压时弹性挤占相邻宽度；ConnectedButtonGroup 用于单选切换。"
      title="按钮组"
    >
      <div className="flex flex-col gap-0.5">
        <DemoPanel
          meta="按住任意按钮感受弹性宽度变化"
          title="标准按钮组（ButtonGroup）"
        >
          <div className="flex flex-wrap items-center gap-6">
            <ButtonGroup aria-label="发布操作">
              <Button type="button" variant="secondary">
                保存草稿
              </Button>
              <Button type="button">立即发布</Button>
            </ButtonGroup>

            <ButtonGroup aria-label="播放控制">
              <Button type="button" variant="secondary">
                <SkipBackIcon aria-hidden="true" />
                上一首
              </Button>
              <Button onClick={() => setIsPlaying((prev) => !prev)} type="button">
                {isPlaying ? (
                  <PauseIcon aria-hidden="true" />
                ) : (
                  <PlayIcon aria-hidden="true" />
                )}
                {isPlaying ? '暂停' : '播放'}
              </Button>
              <Button type="button" variant="secondary">
                <SkipForwardIcon aria-hidden="true" />
                下一首
              </Button>
            </ButtonGroup>

            <ButtonGroup aria-label="紧凑操作">
              <Button size="sm" type="button" variant="secondary">
                复制
              </Button>
              <Button size="sm" type="button" variant="secondary">
                移动
              </Button>
              <Button size="sm" type="button" variant="secondary">
                重命名
              </Button>
              <Button size="sm" type="button" variant="destructive-outline">
                移除
              </Button>
            </ButtonGroup>
          </div>
        </DemoPanel>

        <DemoPanel
          meta={`当前视图：${VIEW_LABELS[viewMode]}`}
          title="连接式按钮组（ConnectedButtonGroup · default）"
        >
          <ConnectedButtonGroup<ViewMode>
            aria-label="视图切换"
            onValueChange={(value) => setViewMode(value)}
            value={viewMode}
          >
            <ConnectedButtonGroupItem value="list">
              <ListIcon aria-hidden="true" />
              列表
            </ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem value="grid">
              <GridIcon aria-hidden="true" />
              网格
            </ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem value="timeline">
              <ClockIcon aria-hidden="true" />
              时间轴
            </ConnectedButtonGroupItem>
          </ConnectedButtonGroup>
        </DemoPanel>

        <DemoPanel
          meta={`当前筛选：${quality}`}
          title="紧凑尺寸与禁用项（ConnectedButtonGroup · sm）"
        >
          <ConnectedButtonGroup<QualityFilter>
            aria-label="音质筛选"
            onValueChange={(value) => setQuality(value)}
            size="sm"
            value={quality}
          >
            <ConnectedButtonGroupItem value="all">全部</ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem value="lossless">
              无损
            </ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem value="hires">
              高解析
            </ConnectedButtonGroupItem>
            <ConnectedButtonGroupItem disabled value="archived">
              已归档
            </ConnectedButtonGroupItem>
          </ConnectedButtonGroup>
        </DemoPanel>
      </div>
    </PageSection>
  )
}

export function SwitchDemoSection() {
  const [autoScan, setAutoScan] = useState(true)
  const [gapless, setGapless] = useState(false)
  const [showX, setShowX] = useState(false)

  return (
    <PageSection
      description="Switch：开启为主题色实底与勾图标，关闭为描边（默认不显示叉图标，可通过 showUncheckedIcon 开启）。"
      title="开关"
    >
      <div className="flex flex-col gap-0.5">
        <DemoPanel title="独立开关">
          <div className="flex flex-wrap items-center gap-x-10 gap-y-4">
            <div className="flex items-center gap-3">
              <Switch
                checked={autoScan}
                id="demo-switch-autoscan"
                onCheckedChange={setAutoScan}
              />
              <label
                className="flex cursor-pointer flex-col"
                htmlFor="demo-switch-autoscan"
              >
                <span className="font-medium text-sm">启动时自动扫描</span>
                <span className="text-muted-foreground text-xs">
                  {autoScan ? '已开启' : '已关闭'}
                </span>
              </label>
            </div>

            <div className="flex items-center gap-3">
              <Switch
                checked={gapless}
                id="demo-switch-gapless"
                onCheckedChange={setGapless}
              />
              <label
                className="flex cursor-pointer flex-col"
                htmlFor="demo-switch-gapless"
              >
                <span className="font-medium text-sm">无缝播放衔接</span>
                <span className="text-muted-foreground text-xs">
                  {gapless ? '已开启' : '已关闭'}
                </span>
              </label>
            </div>

            <div className="flex items-center gap-3">
              <Switch
                checked={showX}
                id="demo-switch-show-x"
                onCheckedChange={setShowX}
                showUncheckedIcon
              />
              <label
                className="flex cursor-pointer flex-col"
                htmlFor="demo-switch-show-x"
              >
                <span className="font-medium text-sm">显示关闭图标</span>
                <span className="text-muted-foreground text-xs">
                  showUncheckedIcon
                </span>
              </label>
            </div>
          </div>
        </DemoPanel>

        <DemoPanel title="禁用状态">
          <div className="flex flex-wrap items-center gap-x-10 gap-y-4">
            <div className="flex items-center gap-3">
              <Switch
                checked={false}
                disabled
                id="demo-switch-disabled-off"
              />
              <label
                className="text-muted-foreground text-sm"
                htmlFor="demo-switch-disabled-off"
              >
                禁用（关闭）
              </label>
            </div>

            <div className="flex items-center gap-3">
              <Switch
                checked={true}
                disabled
                id="demo-switch-disabled-on"
              />
              <label
                className="text-muted-foreground text-sm"
                htmlFor="demo-switch-disabled-on"
              >
                禁用（开启）
              </label>
            </div>
          </div>
        </DemoPanel>
      </div>
    </PageSection>
  )
}

const CHECKBOX_OPTIONS = [
  { id: 'flac', label: 'FLAC 无损' },
  { id: 'alac', label: 'ALAC 无损' },
  { id: 'mp3', label: 'MP3' },
] as const

export function CheckboxDemoSection() {
  const [selected, setSelected] = useState<string[]>(['flac'])
  const allChecked = selected.length === CHECKBOX_OPTIONS.length
  const indeterminate = selected.length > 0 && !allChecked

  const toggleAll = (checked: boolean) => {
    setSelected(checked ? CHECKBOX_OPTIONS.map((item) => item.id) : [])
  }

  const toggleItem = (id: string, checked: boolean) => {
    setSelected((prev) =>
      checked ? [...prev, id] : prev.filter((item) => item !== id),
    )
  }

  return (
    <PageSection
      description="Checkbox：圆润方角配实底勾选与半选态，按下时弹性收缩并带柔和光晕；用于表格多选与多项勾选，二元设置开关请使用 Switch。"
      title="复选框"
    >
      <div className="flex flex-col gap-0.5">
        <DemoPanel
          meta={`已选 ${selected.length} / ${CHECKBOX_OPTIONS.length}`}
          title="全选与半选（Indeterminate）"
        >
          <div className="flex flex-col gap-3">
            <label className="flex w-fit cursor-pointer items-center gap-2.5 font-medium text-sm">
              <Checkbox
                checked={allChecked}
                indeterminate={indeterminate}
                onCheckedChange={(checked) => toggleAll(checked === true)}
              />
              全部音频格式
            </label>
            <div className="ms-7 flex flex-wrap items-center gap-x-6 gap-y-2.5">
              {CHECKBOX_OPTIONS.map((option) => (
                <label
                  className="flex cursor-pointer items-center gap-2.5 text-sm"
                  key={option.id}
                >
                  <Checkbox
                    checked={selected.includes(option.id)}
                    onCheckedChange={(checked) =>
                      toggleItem(option.id, checked === true)
                    }
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </div>
        </DemoPanel>

        <DemoPanel title="错误与禁用状态">
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <Checkbox aria-invalid="true" />
              校验未通过
            </label>
            <label className="flex cursor-pointer items-center gap-2.5 text-sm">
              <Checkbox aria-invalid="true" defaultChecked />
              校验未通过（已选）
            </label>
            <label className="flex cursor-not-allowed items-center gap-2.5 text-muted-foreground text-sm">
              <Checkbox disabled />
              禁用（未选）
            </label>
            <label className="flex cursor-not-allowed items-center gap-2.5 text-muted-foreground text-sm">
              <Checkbox checked disabled />
              禁用（已选）
            </label>
            <label className="flex cursor-not-allowed items-center gap-2.5 text-muted-foreground text-sm">
              <Checkbox disabled indeterminate />
              禁用（半选）
            </label>
          </div>
        </DemoPanel>
      </div>
    </PageSection>
  )
}

export function SliderDemoSection() {
  const [volume, setVolume] = useState<number>(68)
  const [progress, setProgress] = useState<number>(42)
  const [gain, setGain] = useState<number>(75)
  const [bpmRange, setBpmRange] = useState<number[]>([85, 130])
  const [eqBands, setEqBands] = useState<[number, number, number]>([65, 48, 78])

  return (
    <PageSection
      description="Slider：饱满双色胶囊轨道配垂直胶囊滑块，拖动时弹性收窄并带主题色光晕，支持 sm / default / lg 三档尺寸、双滑块范围与垂直方向。"
      title="滑块"
    >
      <div className="flex flex-col gap-0.5">
        <DemoPanel title="尺寸（sm / default / lg）">
          <div className="grid gap-6 md:grid-cols-3">
            <Slider
              getAriaLabel={() => '播放进度'}
              max={100}
              min={0}
              onValueChange={(value) => {
                setProgress(Array.isArray(value) ? (value[0] ?? 0) : value)
              }}
              size="sm"
              value={progress}
            >
              <div className="mb-1.5 flex items-center justify-between text-sm">
                <span className="font-medium">sm · 播放进度</span>
                <SliderValue>
                  {(values) => `${values[0] ?? progress}%`}
                </SliderValue>
              </div>
            </Slider>

            <Slider
              getAriaLabel={() => '输出音量'}
              max={100}
              min={0}
              onValueChange={(value) => {
                setVolume(Array.isArray(value) ? (value[0] ?? 0) : value)
              }}
              value={volume}
            >
              <div className="mb-1.5 flex items-center justify-between text-sm">
                <span className="font-medium">default · 输出音量</span>
                <SliderValue>
                  {(values) => `${values[0] ?? volume}%`}
                </SliderValue>
              </div>
            </Slider>

            <Slider
              getAriaLabel={() => '主增益'}
              max={100}
              min={0}
              onValueChange={(value) => {
                setGain(Array.isArray(value) ? (value[0] ?? 0) : value)
              }}
              size="lg"
              value={gain}
            >
              <div className="mb-1.5 flex items-center justify-between text-sm">
                <span className="font-medium">lg · 主增益</span>
                <SliderValue>
                  {(values) => `${values[0] ?? gain}%`}
                </SliderValue>
              </div>
            </Slider>
          </div>
        </DemoPanel>

        <DemoPanel title="双滑块范围与禁用态">
          <div className="grid gap-6 md:grid-cols-2">
            <Slider
              getAriaLabel={(index) => (index === 0 ? '最小 BPM' : '最大 BPM')}
              max={200}
              min={40}
              onValueChange={(value) => {
                if (Array.isArray(value)) setBpmRange(value)
              }}
              step={5}
              value={bpmRange}
            >
              <div className="mb-1.5 flex items-center justify-between text-sm">
                <span className="font-medium">速度范围（步进 5）</span>
                <span className="font-medium text-muted-foreground text-xs tabular-nums">
                  {bpmRange[0]}–{bpmRange[1]} BPM
                </span>
              </div>
            </Slider>

            <Slider
              defaultValue={40}
              disabled
              getAriaLabel={() => '禁用滑块'}
              max={100}
              min={0}
            >
              <div className="mb-1.5 flex items-center justify-between text-sm">
                <span className="font-medium text-muted-foreground">
                  禁用状态
                </span>
                <span className="font-medium text-muted-foreground text-xs tabular-nums">
                  40%
                </span>
              </div>
            </Slider>
          </div>
        </DemoPanel>

        <DemoPanel title="垂直方向（均衡器示例）">
          <div className="flex flex-wrap items-end gap-10 py-2">
            {(['低频', '中频', '高频'] as const).map((label, index) => (
              <div className="flex flex-col items-center gap-2.5" key={label}>
                <Slider
                  className="h-36"
                  getAriaLabel={() => label}
                  max={100}
                  min={0}
                  onValueChange={(value) => {
                    const next = Array.isArray(value) ? (value[0] ?? 0) : value
                    setEqBands((prev) => {
                      const updated: [number, number, number] = [...prev]
                      updated[index] = next
                      return updated
                    })
                  }}
                  orientation="vertical"
                  value={eqBands[index]}
                />
                <span className="text-muted-foreground text-xs tabular-nums">
                  {label} · {eqBands[index]}%
                </span>
              </div>
            ))}
          </div>
        </DemoPanel>
      </div>
    </PageSection>
  )
}
