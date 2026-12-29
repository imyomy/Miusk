# @miusk/lyrics

Miusk 的 React 19 歌词组件，支持 LRC、eLRC、译文和罗马音。解析器以毫秒为单位，播放器跳转回调使用秒。

## 分层入口

解析、时间轴与渲染相互独立，可按需导入：

- `@miusk/lyrics/parse`：`parseLyrics` 与格式无关的解析结果类型（`ParsedLyricLine`、`ParsedLyricWord`、`ParsedLyrics`），不依赖 React。`LrcLine` / `LrcWord` 为这些类型的兼容别名。
- `@miusk/lyrics/timeline`：`buildLyricsTimeline` 接受格式无关的解析结果（`ParsedLyricLine[]`）并归一化为 `LyricLine[]`；`buildDisplayLines`、`linePosition` 与 `findActiveLyricIndex` 基于归一化后的 `LyricLine`（或其展示行）工作。整个入口不依赖 React 或任何解析器，可直接归一化其他格式的歌词数据。
- `@miusk/lyrics/render`：`Lyrics` 组件及其 Props / Handle 类型，只依赖时间轴归一化模型与播放逻辑，不加载解析器。
- `@miusk/lyrics`：保留原有统一导出，同时提供上述类型。

## 接入

```tsx
import { useMemo, type RefObject } from 'react'
import { Lyrics, buildLyricsTimeline, parseLyrics } from '@miusk/lyrics'
import '@miusk/lyrics/style.css'

function TrackLyrics({ content, durationMs, audioRef }: {
  content: string
  durationMs: number
  audioRef: RefObject<HTMLAudioElement | null>
}) {
  const parsed = useMemo(() => parseLyrics(content), [content])
  const lines = useMemo(
    () => buildLyricsTimeline(parsed.lines, durationMs),
    [parsed, durationMs],
  )

  if (!parsed.isSynced) return <pre>{parsed.plainText}</pre>

  return (
    <div style={{ height: '60dvh', display: 'flex', flexDirection: 'column' }}>
      <Lyrics
        lines={lines}
        audio={audioRef}
        onSeek={(seconds) => {
          if (audioRef.current) audioRef.current.currentTime = seconds
        }}
      />
    </div>
  )
}
```

`audio` 支持直接传入 `HTMLMediaElement`、`RefObject<HTMLMediaElement | null>`、getter 函数或 `null`；音频元素与歌词同批或稍后挂载时会自动绑定。`onSeek` 为可选回调，不传时点击歌词行会直接更新 `audio.currentTime`。切换歌曲或歌词版本时建议用对应 ID 作为 React 的 `key`，手动滚动结束约 3 秒后恢复跟随。

`showTranslation`、`showRomanization` 和 `blurPlayedLines` 默认开启。用 `alignPosition` 设置当前行在视口内的位置，默认值为 `0.3`。

原文、译文和罗马音各自根据首个强方向字符确定排版方向。阿拉伯语、希伯来语等从右向左书写的原文，逐字高亮也从右侧开始。歌词区域尺寸变化时会重新定位当前行，手动浏览期间保持用户的滚动位置。

### 前奏和间奏

当首句开始前或两句之间有至少 5 秒的空档时，组件用三个圆点依次显示进度。提示跟随音频暂停、变速和跳转，不可点击，也不会写入解析结果。普通 LRC 可用独立时间戳结束上一句，例如：

```lrc
[00:08]第一句
[00:12]
[00:20]第二句
```

这里的前奏和间奏各为 8 秒。已有句尾时间戳时优先使用它。只有两句开始时间时，上一句持续到下一句开始，不推测间奏。

### 定位当前行

在上例中从 React 导入 `useRef`，从 `@miusk/lyrics` 导入类型 `LyricsHandle`。在组件顶层创建 `const lyricsRef = useRef<LyricsHandle>(null)`，给 `<Lyrics>` 传入 `ref={lyricsRef}`。调用 `lyricsRef.current?.scrollToCurrent()` 可立即恢复跟随，播放进度保持不变。

### 外观定制

组件类名前缀为 `.miusk-lc`（子元素为 `.miusk-lc-row`、`.miusk-lc-text`、`.miusk-lc-word`、`.miusk-lc-romanization`、`.miusk-lc-translation`），CSS 变量前缀为 `--miusk-lc-*`：

- 快捷 Props（可选，传入时才写入对应内联变量，不传时不覆盖外部 CSS / `@media`）：
  - `fontSize`：`number | string`（数字按 `px` 处理）
  - `pastBlur`：`number | string`（数字按 `px` 处理；设为 `0` / `'0px'` 时自动关闭模糊）
  - `fontWeight`：`number | string`
  - `activeColor`：`string`
- 类型化 `style`（`LyricsStyle`）：可直接传入 `--miusk-lc-*` 变量并获得类型提示与自动补全。
- 支持的 CSS 变量：
  - `--miusk-lc-font-size`（默认 `1.35rem`）
  - `--miusk-lc-font-weight`（默认 `700`）
  - `--miusk-lc-line-height`（默认 `1.375`）
  - `--miusk-lc-line-gap`（默认 `0.8em`）
  - `--miusk-lc-active-color`（默认 `inherit`）
  - `--miusk-lc-inactive-opacity`（默认 `0.4`，同时联动未唱字透明度）
  - `--miusk-lc-past-blur`（默认 `1px`）
  - `--miusk-lc-translation-size`（默认 `0.78em`）
  - `--miusk-lc-translation-weight`（默认 `600`）
  - `--miusk-lc-romanization-size`（默认 `0.48em`）
  - `--miusk-lc-romanization-weight`（默认 `inherit`）

开启模糊时，组件仅模糊已播放行，并通过 `IntersectionObserver`（上下 200px 缓冲区）自动剥离视口外行的 `filter`，同时在手动浏览期间关闭模糊以保持原生滚动流畅度。

在仓库根目录运行 `bun --filter @miusk/lyrics test` 和 `bun --filter @miusk/lyrics typecheck`。逐字高亮渐变、方向与动画终点的浏览器回归测试需要 Chromium（自动查找 `helium`、`chromium`、`google-chrome`，也可设置 `CHROME_BIN`），单独运行 `bun --filter @miusk/lyrics test:browser`。
