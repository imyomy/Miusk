# Miusk Web Admin — Agent Guide (`apps/web`)

## 定位与技术栈

`@miusk/web` 是 Miusk 的管理后台前端，位于根仓库 Bun Workspaces 中：

- **框架**：纯静态 Vite SPA，TanStack Router 文件路由 + TanStack Query（不使用 SSR / Server Functions / BFF）
- **构建 / 样式**：Vite 8 + Tailwind CSS v4
- **组件库**：`@coss/ui`（基于 `@base-ui/react`，已安装于 `src/components/ui/`；新增组件用 `bunx --bun shadcn@latest add @coss/<name>`，**严禁混入 Radix 原语**）
- **动态配色**：`@material/material-color-utilities` `^0.4.0`（官方 Monet 引擎，`specVersion: '2025'`，固定使用 `EXPRESSIVE`）
- **动效**：`motion`（`MotionProvider` 异步加载引擎，组件用 `m.*`；弹簧参数在 `src/lib/motion.ts`）
- **图标**：Material Symbols Rounded（`unplugin-icons` + `@iconify-json/material-symbols`）
- **共享契约**：`@miusk/shared`（`workspace:*`）
- **同步歌词**：[包接口与样式](../../packages/lyrics/README.md)，由 `features/player/lyrics-drawer.tsx` 接入，样式从 `src/styles.css` 导入

## UI/UX 设计指导

开展前端界面工作时，先阅读 miusk-admin-ui Skill，按需读取其 references 下的说明。整体气质是活泼但克制，组件外观以 [component-style.md](../../.agents/skills/miusk-admin-ui/references/component-style.md) 为准。组件正在从 coss 默认样式逐步改为项目自维护，行为继续使用 Base UI；已自维护的组件不要再用 CLI 覆盖。

**写页面前先查 [“用哪个组件”](../../.agents/skills/miusk-admin-ui/references/component-style.md#用哪个组件)**：分区用 `PageSection`，设置项用 `SegmentedList`，数据用 `Table variant="segmented"`，单选用 `ConnectedButtonGroup`，颜色用 `ColorPicker`。

最容易做错的五点：

1. **页面要饱满**：不允许一整页只有一小块 Card 有内容、其余全空。去掉边框但内容仍缩在一角，同样不合格。能铺满页面的容器可以使用。
2. **替用户做决定**：指删去“从图片取色”这类意义不明的功能，不是删减现有功能。用途清楚的功能必须保留，想删去指导未点名的功能先问用户。
3. **说明只删废话**：删去复述标题的句子和技术术语，有用的说明直接显示，不藏进 Tooltip。
4. **切换控件不位移**：侧边栏切换按钮等控件在切换前后停在同一屏幕位置。
5. **操作就近放置**。新增操作优先放到对应内容或工具栏旁，避免在行尾「⋯」菜单重复已有入口。批量操作放在列表工具栏。
   - 曲目行尾菜单只保留「下一首播放」「加入队列」「添加到歌单」，可编辑的歌单另提供「移出歌单」。
   - 点击曲目行或选择搜索结果打开详情侧栏，点击列表封面或音轨号播放或暂停。在侧栏点击专辑名进入专辑，点击封面管理图片。编辑标签、编辑或添加歌词、写回文件分别放在「基础标签」「歌词」「文件与元数据」分区。

当前导航与权限约定见 [navigation-ia.md](../../.agents/skills/miusk-admin-ui/references/navigation-ia.md)。实现页面时，按实际需要查阅 [visual-system.md](../../.agents/skills/miusk-admin-ui/references/visual-system.md) 与 [page-archetypes.md](../../.agents/skills/miusk-admin-ui/references/page-archetypes.md)。

## 常用命令

建议在仓库根目录执行：

```bash
bun run dev:web        # 启动 Vite 开发服务（0.0.0.0:3000）
bun run build:web      # 生产构建静态 SPA → dist/ 并生成 src/routeTree.gen.ts
bun run typecheck:web  # 校验歌词包、API Client、Web 和 Service Worker
bun run test:web       # 运行 Web、歌词包与 API Client 测试，浏览器依赖见 README.md
bash scripts/browser-smoke.sh  # 隔离同源真实浏览器验收（--cross-origin / --web-url / --skip-build）
```

- **依赖安装**：新增或升级依赖后，统一回到**仓库根目录**执行 `bun install`，确保锁文件只存在于根目录 `bun.lock`，**不要在 `apps/web` 下保留子 `bun.lock` / `bun.lockb`**。
- **路由生成**：新增/重命名 `src/routes/` 文件后，先执行 `bun run build:web`（或保持 `dev:web` 运行）刷新 `src/routeTree.gen.ts`，再运行 `bun run typecheck:web`。

## 目录结构

```text
apps/web/
├── components.json              # shadcn CLI + @coss registry 配置
├── Caddyfile                    # 自托管静态资源、SPA 深链与 /api/* 同源反代
├── caddy-entrypoint.sh          # 规范化代理 IP 列表并启动 Caddy
├── index.html                   # SPA 入口（构建注入主题脚本 + #root）
├── package.json                 # @miusk/web
├── tsconfig.json                # strict + verbatimModuleSyntax + noUnusedLocals
├── vite.config.ts               # devtools + tailwindcss + tanstackRouter + react + PWA 插件
├── public/                      # 网站图标与 .assetsignore；更换图标方法见 README.md
└── src/
    ├── main.tsx                 # 挂载 RouterProvider 与全局样式
    ├── router.tsx               # TanStack Router 实例，默认的报错 / 404 / 加载页
    ├── styles.css               # Tailwind v4 + @coss/style 语义变量 + 字体导入
    ├── routeTree.gen.ts         # 自动生成的路由树（勿手改）
    ├── api/                     # 浏览器直连 MiuskClient：连接运行时、客户端/loader 辅助、媒体/存储/SSE
    ├── components/
    │   ├── color-picker.tsx     # 自维护取色器（ColorPicker / ColorSwatch）
    │   ├── icons/               # 自维护分段双色块定制图标（按 layout / navigation / appearance / media 分域）
    │   ├── ui/                  # 基础组件（coss 与自维护，清单见 component-style.md）
    │   ├── layout/              # 应用壳层组件（auth-server / session-sync / app-sidebar / command-palette / top-bar / desktop-window-controls / route-fallbacks 等）
    │   └── settings/            # 设置页分区组件（appearance / desktop / profile / password / sessions / subsonic）
    ├── features/                # dashboard / library / music / player / component-demo
    ├── sw.ts                    # Serwist，仅缓存静态资源；导航与 API 一律网络优先
    ├── hooks/                   # 媒体查询与可撤销操作
    ├── lib/                     # utils / format / monet / color / theme / motion / desktop / request-env 等工具
    ├── integrations/            # TanStack Query 与 motion 集成
    └── routes/
        ├── __root.tsx           # 根布局（HeadContent + QueryClientProvider + Theme/Toast/SessionSync）
        ├── index.tsx            # 入口分流
        ├── login.tsx            # 登录页
        ├── register.tsx         # 注册 / 首次管理员初始化页
        ├── forbidden.tsx        # 403 无权访问页
        ├── _authenticated.tsx   # 登录态布局路由 Guard、PlayerProvider 与侧边栏应用壳
        └── _authenticated/
            ├── dashboard.tsx    # 曲库、扫描、最近添加与收听统计
            ├── libraries.tsx    # 曲库与扫描管理
            ├── tracks.tsx       # 曲目列表
            ├── albums.* / artists.* / playlists.*  # 列表与详情
            ├── settings.tsx     # 外观与主题 / 个人资料 / 改密 / 设备会话 / Subsonic 凭据
            ├── admin.users.tsx  # 管理员用户 CRUD
            └── admin.audit.tsx  # 管理员审计日志
```

## 浏览器直连约定

1. **连接与鉴权**：
   - 全部后端请求直接调用 `@miusk/api-client` 的 `MiuskClient`；不要在组件里直接 `fetch`，也不再为查询或提交叠加额外 BFF/Zod 包装层。
   - 路由 loader 统一用 `src/api/loader.ts` 的 `loadApi(currentPath, (client) => ...)`（自动处理 401/403 跳转与错误文案），失败交给错误页，**不要用 0 或空数组代替**；TanStack Query 与组件异步操作使用 `src/api/client.ts` 的 `getApiClient`、`callApi`、`toApiError`、`formatApiError`，响应式状态使用 `src/api/use-connection.ts` 的 `useApiClient` / `useConnectionSnapshot`。
   - 服务器地址与会话恢复由 `api/runtime.ts` 统一管理并暴露包含 `userId` 与 `loss` 的单一可订阅快照：优先用户明确选择的地址，其次 `VITE_MIUSK_SERVER_URL`（或桌面端 `defaultServerUrl`），否则浏览器同源（桌面端不自动探测 `miusk://app`）。访问令牌只在内存；浏览器将刷新令牌仅存于当前标签页的 `sessionStorage`（不写入 `localStorage`），桌面端则通过 `window.miuskDesktop.session` 交由主进程加密持久化（不写 `sessionStorage`），且只发给完成探测的同一服务器；账号或服务器变更时同步清理图片 Blob URL。退出、会话失效或显式切换服务器时清除恢复记录；播放器队列与进度按服务器和用户另行持久化。
   - 桌面端集成通过 `src/lib/desktop.ts` 读取可选的 `window.miuskDesktop`（类型来自 `@miusk/shared`），Web 模式下无副作用。桌面态下自动同步窗口状态/主题、启用标题栏控制与设置页「桌面应用」分区、通过主进程 `probeServer` 建立受控 CORS 授权，并将播放历史 `source` 标记为 `NATIVE`。
   - 登录/注册页必须确认当前服务器后才允许提交凭据（`useAuthServerSelection` + `AuthServerField`）；静态域首次连接需在页面选择后端地址（默认同源探测失败是正常的），切换服务器成功清空密码字段，探测失败可修改地址恢复。跨源需后端允许 CORS；HTTPS 页面不能访问 HTTP 局域网服务器。
2. **会话隔离与清理**：
   - 账号/服务器切换由 `components/layout/session-sync.tsx` 订阅 `api/runtime.ts` 快照，统一清除 Query 缓存与路由缓存（终态会话失效绕过编辑器导航拦截）；播放器以 `serverUrl:userId` 作为 key 重挂载，存储键由 `player-storage.ts` 按服务器与用户分区。
   - 播放票据（`createPlaybackTicket`）仅存内存且不记录日志，按需在播放或跳转时签发（恢复队列时不预签票据）；音频直连 Ktor Range。过期或解码错误按需换票并保留进度，重试最多一次，稳定播放 5 秒后重置重试预算。
   - 扫描 SSE 通过 `api/scan-events.ts` 使用 Bearer 流解析与重连；组件卸载或会话变化时中止。
3. **模块组织与缓存边界**：
   - 新增曲库、扫描、刮削、歌单、插件、播放器等业务模块优先按域聚拢在 `src/features/<domain>/`，`routes/` 保持薄壳。
   - 图片（缩略图/原图、头像、匹配封面、MediaSession）统一经 `api/media.ts` 的 `getImageUrlStore(client)` 租约获取 Blob URL，并在 effect cleanup 中释放。租约同步返回，`url` 为异步结果，未完成的请求在最后一个租约释放时取消，已加载的 Blob URL 与 `204` 空头像结果在当前会话内通过有限容量 LRU 复用，并在登出/切号/切换服务器时同步撤销。
   - Service Worker 只缓存静态资源与离线回退；受保护数据、播放票据、音频与 `/api/` 一律不缓存。
   - 可使用 Caddy（`Caddyfile`，`/api/*` 透明反代）、Ktor `MIUSK_WEB_DIR` 或 Cloudflare Workers Static Assets（根 `wrangler.jsonc`）托管同一份 `dist/`；Workers 仅静态托管不中转 API，`public/.assetsignore` 保证不发布预压缩 sidecar 与敏感文件。根 `vercel.json` 同样纯静态托管 `dist/`（构建时跳过预压缩并移除 `.assetsignore`，仅 SPA 路由回退 `index.html`），不代理 `/api`。
   - 播放器状态由 `features/player/player-context.tsx` 管理。队列可重复收录同一曲目，恢复时用队列索引区分。持久化由 `player-storage.ts` 与 `playback-writer.ts` 处理，恢复、媒体事件和自动切歌都不能抢走其他标签页的写入权。
4. **TypeScript 严格规则**：
   - `tsconfig.json` 开启了 `verbatimModuleSyntax: true`、`noUnusedLocals: true`、`noUnusedParameters: true`；纯类型导入必须使用 `import type`。
   - 新增或修改错误码展示时，优先复用 `@miusk/shared` 的 `formatLibraryError` / `formatAuthError` / `formatAuditEventType` 及 RBAC 辅助函数（`hasRole`、`hasPermission`）。

## `@coss/ui` 与样式避坑指南

- **安装组件**：`bunx --bun shadcn@latest add @coss/<name>`（`components.json` 已配置 `"@coss": "https://coss.com/ui/r/{name}.json"`）。
- **样式与字体**：
  - `src/styles.css` 中 **不要把 `--alpha(...)` 改成 `color-mix()` 或 `rgba()`**（这是合法的 Tailwind v4 语法）。
  - `geist` 包未导出 `.`，字体引入保持 `@import "geist/css/mono.css";` 与 `@import "@fontsource-variable/inter";`。
  - **`html` 全局字体必须是 `--font-sans`（配合中文无衬线回退栈），严禁再挂 `font-mono`**；等宽字体仅用于 Token、API Key、前缀、IP、哈希、端点路径和 `<kbd>`/`<code>`。
  - `src/routes/__root.tsx` 保持 `<body className="relative ...">` 与 `<div className="isolate min-h-dvh">` 包装，确保 Base UI Portal 层叠正常。
  - Monet 动态色彩改动需同步检查变量映射与主题初始化缓存，具体产品选项由 UI 设计判断决定。
  - 表单控件使用可访问的标签与错误关联。仅当用途或格式需要补充解释时添加 FieldDescription；按钮显式声明 type。
  - 对话框表单将标题与表单内容正确组合。菜单唤起的对话框作为菜单的兄弟节点受控渲染。异步确认期间由普通按钮承载提交。
  - Select 使用 items-first 组合并包含 SelectValue。装饰性图标使用 aria-hidden 属性。
  - 短暂操作反馈使用 Toast；持续且需要处理的状态留在页面。按内容需要使用 Empty 和 Skeleton，不要求附加重复说明文案。
  - 侧边抽屉使用项目现有的 Drawer 实现。
  - Dialog、AlertDialog 与 Drawer 的取消/关闭按钮使用 ghost 样式，outline 留给打开浮层的触发器或次级动作。
  - Dialog 内含表单时，DialogHeader 放在表单外，Form 使用 contents 布局包裹 DialogPanel 与 DialogFooter。
  - AlertDialog 异步确认使用普通 Button 承载 loading 状态，不用 AlertDialogClose 包裹异步提交。

## 当前待清理项

1. src/components/ui/sidebar.tsx 的局域网 HTTP Cookie 持久化需要保留特性检测与回退处理。
2. package.json 中的 TanStack Devtools 应放在开发依赖。
