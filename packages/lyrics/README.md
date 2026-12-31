# @miusk/lyrics

Miusk 的 React 19 歌词组件，支持 LRC、eLRC、译文、罗马音与多声部重叠（背景人声、左右对唱和合唱）。解析器以毫秒为单位，播放器跳转回调使用秒。

## 分层入口

解析、时间轴与渲染相互独立，可按需导入：

- `@miusk/lyrics/parse`：`parseLyrics` 与格式无关的解析结果类型（`ParsedLyricLine`、`ParsedLyricWord`、`ParsedLyrics`），不依赖 React。`LrcLine` / `LrcWord` 为这些类型的兼容别名。
- `@miusk/lyrics/timeline`：`buildLyricsTimeline` 接受格式无关的解析结果（`ParsedLyricLine[]`）并归一化为 `LyricLine[]`；`lineActivity` / `findActiveLyricIndexes` 返回同一时刻所有活跃行与主行，`buildDisplayLines`、`linePosition` 与 `findActiveLyricIndex` 基于归一化后的 `LyricLine`（或其展示行）工作。整个入口不依赖 React 或任何解析器，可直接归一化其他格式的歌词数据。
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

原文、译文和罗马音各自根据首个强方向字符确定排版方向。阿拉伯语、希伯来语等从右向左书写的原文，逐字高亮也从右侧开始。浏览器无法执行逐字动画时，当前行仍会完整显示。逐字时间戳可以用尖括号，句尾可以用方括号，例如 `[00:01]<00:01>一<00:02>句[00:03]`。

播放时相邻行平滑切换，跨越一屏的跳转直接定位。字号、换行或视口尺寸改变时会重新对齐当前行。手动浏览期间保持滚动位置，已唱行恢复清晰，点选任意声部后恢复跟随。启用系统的减少动态效果设置时，滚动直接定位，行间淡入淡出和间奏圆点缩放停用。

### 前奏和间奏

当首句开始前或两句之间有至少 5 秒的空档时，组件用三个圆点依次显示进度。提示跟随音频暂停、变速和跳转，不可点击，也不会写入解析结果。普通 LRC 可用独立时间戳结束上一句，例如：

```lrc
[00:08]第一句
[00:12]
[00:20]第二句
```

这里的前奏和间奏各为 8 秒。已有句尾时间戳时优先使用它。只有两句开始时间时，上一句持续到下一句开始，不推测间奏。

### 多声部、背景人声与对唱

在行首时间戳后紧跟显式标记，可任意组合：

- `[v:<id>]`：声部标识，`<id>` 可为任意非空文本（如 `[v:1]`、`[v:2]`、`[v:lead]`）。
- `[bg]`：背景人声，可与任意声部组合。
- `[M]` / `[F]` / `[D]`：对唱角色，分别为左对齐男声、右对齐女声、居中合唱；也可写成 `[M:<id>]` / `[F:<id>]` / `[D:<id>]` 指定声部标识。

只有时间戳后紧跟的上述标记才会被识别，正文里的 `[Verse: 1]`、`M:` 等普通文本保持原样。同一时间戳、同一声部（含 `[bg]` 状态与对唱角色）的额外行仍作为译文/罗马音合并；不同声部的同时间戳行保持独立并同时高亮。跨声部重叠无需声部标记，只要显式结束时间存在，同样会同时活跃。可直接粘贴的示例：

```lrc
[00:10.00][v:1][M]主唱开口
[00:10.00][v:1][M]Lead vocal
[00:10.00][v:2][F]对唱回应
[00:10.00][v:2][F]Answer vocal
[00:10.00][bg]背景和声[00:12.00]
[00:10.00][bg]Background echo
[00:12.50][v:1][M] <00:12.50>逐<00:12.80>字<00:13.10>主唱<00:13.80>
[00:12.50][v:2][F] <00:12.50>Second <00:13.50>voice<00:15.00>
[00:16.00][D]全体合唱[00:19.00]
[00:16.00][D]Everyone sings
[00:20.00][v:1][bg]短促回声[00:21.00]
```

- 译文与罗马音按声部归属；给译文行使用相同的 `[v:…]`、`[bg]` 与角色标记即可。
- 未写结束时间的行只按**同一完整声部身份**（声部 id、角色与是否背景）的下一句回退，不会被其他声部的重叠句或带标记空行截断；同声部的最后一句回退到曲终（曲长未知时按 +5 秒）。例如 `[bg]` 与 `[v:1][bg]` 属于不同轨道，持续整段或需要提前结束的背景、重叠行请写显式结束时间，或用同声部带标记的空时间戳收尾。`[D]` 合唱行与普通前景行（不含 `[bg]`）互相切换时自然交接。
- 每行逐字或逐行独立计时；同一时刻多行同时获得 `aria-current` 并各自推进进度。播放、暂停、变速与回跳对全部活跃行生效。
- 滚动锚点优先选择主唱（未标记行优先于显式声部，前景优先于背景），背景人声不会抢走焦点。
- 展示样式保持克制：`[M]` 左对齐、`[F]` 右对齐、`[D]` 居中；`[bg]` 略缩小并缩进、透明度更低。组件行元素带有 `data-voice`、`data-role` 与 `data-background`，可按需覆盖样式。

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
  - `--miusk-lc-translation-size`（默认 `0.7em`）
  - `--miusk-lc-translation-weight`（默认 `600`）
  - `--miusk-lc-romanization-size`（默认 `0.56em`）
  - `--miusk-lc-romanization-weight`（默认 `inherit`）

开启模糊时，组件仅模糊已播放行，并通过 `IntersectionObserver`（上下 200px 缓冲区）自动剥离视口外行的 `filter`，同时在手动浏览期间关闭模糊以保持原生滚动流畅度。

在仓库根目录运行 `bun --filter @miusk/lyrics test` 和 `bun --filter @miusk/lyrics typecheck`。逐字高亮渐变、方向与动画终点的浏览器回归测试需要 Chromium（自动查找 `chromium-browser`、`chromium`、`google-chrome`，也可设置 `CHROME_BIN`），单独运行 `bun --filter @miusk/lyrics test:browser`。
