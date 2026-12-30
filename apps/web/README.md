# @miusk/web

Miusk 的 Web 管理后台，基于 TanStack Start、Tailwind CSS v4 与 Base UI。

## 本地运行

在仓库根目录执行：

```bash
bun install
bun run dev:web
```

访问 <http://localhost:3000>。需要先启动 Miusk 后端，默认连接 `http://127.0.0.1:8080`。

首次使用时注册管理员，在「曲库」中扫描后端可访问的音乐目录。扫描期间可查看进度和扫描记录。入库后可浏览专辑、艺术家和曲目，管理收藏与歌单。

## 曲目多选

有元数据编辑权限时，在「曲目」页开启「多选」。例如，要从 100 首筛选结果中排除一首，点击「全选筛选结果」，取消勾选该曲目，确认表头显示「已选 99 首」，再点「编辑标签」。只需选当前页时，使用表头复选框。

[选择状态](src/features/music/track-selection.ts)区分手动勾选和跨页全选。跨页全选只保留筛选条件、总数和排除的 ID，翻页时沿用。用「清空选择」可留在多选模式，用「取消多选」退出。批量编辑上限和保存方式见[曲库使用指南](../../docs/library.md#跨页选择与批量编辑)。

[批量匹配](../../docs/metadata-plugins.md#批量匹配)由当前页面发起。关闭或刷新页面会中断后续请求，已经保存的修改仍在曲库中。

## 封面缓存

封面地址支持 `?size=128`（曲目与列表缩略图）、`?size=384`（专辑与歌单卡片）和原始尺寸（详情页），旧的 `?thumbnail=true` 仍映射为 128，其他规格会被拒绝。后端按内容哈希与尺寸返回独立 ETag。

生产环境的 Service Worker 按同源作品 ID 与规格缓存成功的图片响应，忽略 Range、异常参数和错误响应，最多保留 300 项并在 14 天后过期。缓存同源共享，退出或换号不会删除已下载的封面；未命中或缓存不可用时仍走现有私有鉴权代理，未登录会返回 401。

## 播放与歌词

播放器按用户在当前浏览器保存队列和进度。刷新后可继续播放，长队列最多恢复当前曲目附近的 500 项。多个标签页同时打开时，最近主动操作播放器的页面负责保存进度。

同步歌词支持点击跳转和手动滚动。手动浏览约 3 秒后恢复跟随，也可立即定位当前行。组件接口见 [@miusk/lyrics](../../packages/lyrics/README.md)。

## 生产运行

`bun run build:web` 生成 `dist/client` 与 `dist/server`。生产镜像使用 `node server.mjs` 提供静态资源、SSR、Server Functions 与流式代理，不是 `vite preview`：

```bash
PORT=3000 HOST=0.0.0.0 MIUSK_API_URL=http://127.0.0.1:8080 node server.mjs
```

Docker 构建使用仓库根目录的 `Dockerfile.web`；非 root 用户运行，健康检查端点为 `/healthz`。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `MIUSK_API_URL` | 后端地址，默认 `http://127.0.0.1:8080` |
| `MIUSK_WEB_TRUSTED_PROXIES` | 生产入口信任的反代 IP，逗号分隔。默认忽略转发头，[部署说明](../../docs/operations.md#客户端地址与-https-反代) |
| `MIUSK_COOKIE_SECURE` | 设为 `true` 或 `false` 可强制指定 Cookie 的 Secure 属性，默认按请求协议判断 |
| `PORT` / `HOST` | 生产服务监听端口与地址，默认 `3000` / `0.0.0.0` |
| `MIUSK_VERSION` | 镜像版本标签与 `/healthz` 返回的版本 |

## 构建与检查

```bash
bun run test:web
bun run typecheck:web
bun run build:web
```

浏览器测试会查找 `chromium`、`google-chrome` 或 `helium`，也可用 `CHROME_BIN` 指定可执行文件。未找到浏览器时相关用例会跳过。单独验证选择状态、编辑弹窗、重试和停止行为，可在仓库根目录执行以下命令。浏览器用例使用模拟接口，不会向音乐平台发送查询。

```bash
bun test apps/web/src/features/music/track-selection.test.ts apps/web/tests/selection.browser.test.ts
```

## 更换网站图标

图形以 `public/favicon.svg` 为准。侧边栏和登录页的 Logo 取它的轮廓并填充当前主题色，因此图形需保持透明背景、单色。

标签页图标由 `src/lib/favicon.ts` 按当前主题色生成，关闭动态色彩时使用静态的 `favicon.svg`。更换图形时需同步其中的 `CAT_BODY` 与 `CAT_EYES`，登录页右侧的猫脸也使用它们。

修改后在 `apps/web` 下重新生成位图（需要 ImageMagick 与 librsvg）：

```bash
magick -background none -density 1536 public/favicon.svg -resize 32x32 public/favicon.ico
magick -background white -density 1536 public/favicon.svg -resize 132x132 -gravity center -extent 180x180 -flatten public/apple-touch-icon.png
magick -background white -density 1536 public/favicon.svg -resize 140x140 -gravity center -extent 192x192 -flatten public/icon-192.png
magick -background white -density 1536 public/favicon.svg -resize 374x374 -gravity center -extent 512x512 -flatten public/icon-512.png
magick -background white -density 1536 public/favicon.svg -resize 308x308 -gravity center -extent 512x512 -flatten public/icon-maskable-512.png
```

开发约定见 [AGENTS.md](./AGENTS.md)。
