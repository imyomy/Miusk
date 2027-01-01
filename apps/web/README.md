# @miusk/web

Miusk 的 Web 管理后台，基于 Vite、TanStack Router、TanStack Query、Tailwind CSS v4 与 Base UI 的纯静态单页应用，由浏览器直连 Miusk 服务器。

## 本地运行

在仓库根目录执行：

```bash
bun install
bun run dev:web
```

访问 <http://localhost:3000>。需要先启动 Miusk 后端。开发服务器与后端不同源：首次打开登录/注册页时在「服务器地址」填写 `http://127.0.0.1:8080` 并点击「连接」，或在启动前设置 `VITE_MIUSK_SERVER_URL=http://127.0.0.1:8080`；后端需允许该来源的 CORS（默认 `MIUSK_CORS_ALLOWED_HOSTS=*` 可放行无凭据 Bearer 请求）。

首次使用时注册管理员，在「曲库」中扫描后端可访问的音乐目录。扫描期间可查看进度和扫描记录。入库后可浏览专辑、艺术家和曲目，管理收藏与歌单。

## 曲目多选

有元数据编辑权限时，在「曲目」页开启「多选」。例如，要从 100 首筛选结果中排除一首，点击「全选筛选结果」，取消勾选该曲目，确认表头显示「已选 99 首」，再点「编辑标签」。只需选当前页时，使用表头复选框。

[选择状态](src/features/music/track-selection.ts)区分手动勾选和跨页全选。跨页全选只保留筛选条件、总数和排除的 ID，翻页时沿用。用「清空选择」可留在多选模式，用「取消多选」退出。批量编辑上限和保存方式见[曲库使用指南](../../docs/library.md#跨页选择与批量编辑)。

[批量匹配](../../docs/library.md#跨页选择与批量编辑)由当前页面发起。关闭或刷新页面会中断后续请求，已经保存的修改仍在曲库中。

## 封面与图片

图片规格支持曲目与列表缩略图 `128`、专辑与歌单卡片 `384` 和原始尺寸（详情页）。浏览器通过 `@miusk/api-client` 携带 Bearer 令牌请求受保护图片，并转换为按服务器与连接共享、带引用计数的 Blob URL；退出登录、切换账号或切换服务器时立即释放。

Service Worker 只预缓存应用壳和静态资源（`/assets/`、`index.html`、离线页等）。受保护数据、图片、播放票据、音频 Range 请求与 SPA 导航全部走网络，不写入缓存，也不再清理或复用旧版本的同源封面缓存。

## 播放与歌词

播放器按「服务器 + 用户」隔离保存队列和进度。刷新后可继续播放，长队列最多恢复当前曲目附近的 500 项。多个标签页同时打开时，最近主动操作播放器的页面负责保存进度。

播放时向当前服务器申请短期播放票据后直连音频流；票据只存在内存，不写入本地存储或日志。票据到期或音频解码失败时按需换票并保留播放进度，连续错误不会无限重试。同步歌词支持点击跳转和手动滚动，手动浏览约 3 秒后恢复跟随，也可立即定位当前行。组件接口见 [@miusk/lyrics](../../packages/lyrics/README.md)。

## 直连与连接管理

`src/api/` 封装全部后端请求：连接探测与服务器切换、按服务器/用户隔离的存储键、分服务器 `deviceId`、Bearer 扫描 SSE 流解析与重连、共享/可释放的图片 Blob URL 与头像读取。界面沿用原有 `ApiResult` 形态，校验仍在浏览器使用 Zod 完成。

访问令牌只保存在内存；刷新令牌保存在当前标签页的 `sessionStorage`，用于同一标签页刷新后自动恢复有效会话。退出、会话失效或切换服务器会清除这份记录；打开独立新标签页需要重新登录。用户选择的服务器地址、设备 ID 和按服务器及账号隔离的播放器队列与进度保存在本地。登录/注册页只向已经确认的服务器提交凭据。退出登录或账号/服务器变化时清除 Query 缓存、路由缓存、图片租约、播放器状态与扫描 SSE。

## 生产运行与静态托管

`bun run build:web` 生成纯静态的 `dist/`（`index.html`、`assets/`、`sw.js`、离线页与预压缩产物），不需要 Node 运行时，也不包含 API 中转或服务端会话。所有业务请求由浏览器直接发往用户选择的 Ktor 服务器。

可选托管方式：

- **自托管 Web 镜像（默认 Compose）**：Caddy 非 root 服务提供静态资源、`/healthz`、预压缩与 SPA 深链，并把同源 `/api/*` 透明反代到 Ktor。配置见 `Caddyfile`，Compose 设置 `MIUSK_API_UPSTREAM=miusk:8080` 与可选 `MIUSK_WEB_TRUSTED_PROXIES`（外部反代 IP 列表，Caddy 严格取最右验证地址）；后端需把 Web 容器 IP 加入 `MIUSK_TRUSTED_PROXIES`。
- **Ktor 自身可选同源托管**：设置显式 `MIUSK_WEB_DIR` 指向独立 `dist/` 目录（默认关闭，保留 API-only `GET /`）。
- **Cloudflare Workers Static Assets**：根仓库 `wrangler.jsonc` 仅配置 `assets.directory = ./apps/web/dist` 与 SPA fallback，不提供 Worker 脚本或 API 代理；`public/.assetsignore` 会在上传前排除 `*.br`/`*.gz` 预压缩 sidecar、source map、环境文件、密钥和数据库等敏感内容。独立静态域第一次连接时默认同源探测会失败，需在登录页选择并确认 Ktor 地址；跨源需配置后端 CORS，HTTPS 页面不能访问 HTTP 局域网服务器。本地验收可用：
  ```bash
  npx wrangler dev --config wrangler.jsonc --local --live-reload=false \
    --persist-to /tmp/miusk-wrangler-state --ip 127.0.0.1 --port 8787
  bash scripts/browser-smoke.sh --web-url http://127.0.0.1:8787 --skip-build
  ```
- **Vercel**：根仓库 `vercel.json` 以纯静态方式托管同一份 `dist/`，构建时跳过预压缩（不生成 `.br`/`.gz`）并移除 `.assetsignore`；仅 SPA 路由回退 `index.html`，`/api`、`/rest` 等后端路径不代理，连接与跨源 CORS 要求同上。
- 任意静态服务器均可托管 `dist/`：把 SPA 路由回退到 `index.html`，为 `/assets/` 设置长期不可变缓存，为 `sw.js`、`offline.html`、`manifest.webmanifest` 与 `index.html` 设置 `no-cache`，并对预压缩 `.br`/`.gz` 设置对应 `Content-Encoding`；不要把服务端秘密、`.env` 或构建缓存放入静态目录。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `VITE_MIUSK_SERVER_URL` | 构建/开发时指定的默认服务器地址，可包含子路径；未设置时默认当前页面同源，用户仍可在登录页切换并持久化自己的选择 |

## 构建与检查

```bash
bun run test:web
bun run typecheck:web
bun run build:web
```

真实浏览器验收（隔离临时 Ktor + dist、临时数据与音频，凭据仅内存生成且不输出）：

```bash
bash scripts/browser-smoke.sh              # 每次构建并验证 Ktor MIUSK_WEB_DIR 同源
bash scripts/browser-smoke.sh --skip-build # 复用已有产物
bash scripts/browser-smoke.sh --cross-origin
bash scripts/browser-smoke.sh --web-url http://127.0.0.1:8787 --skip-build
```

脚本覆盖静态资源/深链、首次连接选择服务器、刷新恢复会话、登出后刷新仍保持登出、扫描进度流、元数据编辑、WAV 写回和票据音频播放；`--web-url` 仅接受本机回环 HTTP(S) 根源，固定后端端口被占用会在启动前拒绝。

浏览器测试与验收脚本通过 Playwright 启动 Chromium；未安装 Playwright 浏览器时需先执行 `bunx playwright install chromium`，或设置 `CHROME_BIN` 指定系统 Chrome/Chromium 可执行文件。无可用浏览器时用例会直接失败，不再跳过。单独验证选择状态、编辑弹窗、重试和停止行为，可在仓库根目录执行以下命令。浏览器用例使用模拟接口，不会向音乐平台发送查询。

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
