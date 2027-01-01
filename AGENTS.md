# Miusk — Repository Guide for Agents

## 项目定位

基于 Kotlin、**Ktor 3** 与 Netty 的插件化自托管音乐流媒体后端系统，兼容 **OpenSubsonic** 协议（XML/JSON 双格式），配套独立纯 Kotlin 音频标签引擎 **`miusk-tagger`**、**Vite + TanStack Router SPA + `@coss/ui`** Web 管理后台以及基于 Electron 复用前端与 API Client 的桌面客户端（`@miusk/desktop`）。

仓库采用根目录 Ktor/Gradle 后端（含子模块 `miusk-tagger`）与 Bun Workspaces 管理 TS 子包的混合 Monorepo 结构。

## 子模块指南索引

进入对应目录开展工作时，请优先阅读对应的专属说明文件：

| 范围 | 指南文件 | 主要内容 |
| --- | --- | --- |
| **Ktor 后端**（`src/main`、`src/test`、Gradle / Docker） | [src/AGENTS.md](src/AGENTS.md) | 装配顺序、Exposed 1.x / SQLite WAL、音乐库与扫描器、双轨鉴权、OpenAPI、测试隔离 |
| **音频标签引擎**（`miusk-tagger/`） | [miusk-tagger/AGENTS.md](miusk-tagger/AGENTS.md) | 零依赖纯 Kotlin 音频标签解析库、双模式 Gradle 配置与解析规范 |
| **Web 管理后台**（`apps/web`，`@miusk/web`） | [apps/web/AGENTS.md](apps/web/AGENTS.md) | Vite 纯静态 SPA、浏览器直连 Ktor、内存 Bearer 会话、Monet 动态配色、`@coss/ui` / `@base-ui/react` 规范与避坑 |
| **桌面客户端**（`apps/desktop`，`@miusk/desktop`） | [apps/desktop/AGENTS.md](apps/desktop/AGENTS.md) | Electron 壳层、`miusk://app` 协议、受控单服 CORS、`safeStorage` 加密会话与 Linux 密钥环自动探测 |
| **共享契约包**（`packages/shared`，`@miusk/shared`） | [packages/shared/AGENTS.md](packages/shared/AGENTS.md) | 认证、曲库、收藏、服务器探测与桌面 Bridge 的 TS 契约、RBAC 判断函数、错误码与审计文案映射 |
| **API 客户端**（`packages/api-client`，`@miusk/api-client`） | [packages/api-client/README.md](packages/api-client/README.md) | 框架无关的类型化原生 API 客户端，供 Web 与 Electron 复用 |
| **歌词引擎**（`packages/lyrics`，`@miusk/lyrics`） | [packages/lyrics/README.md](packages/lyrics/README.md) | 零业务依赖的 React 原生滚动逐字歌词渲染器、LRC/eLRC 解析与时间轴归一化 |

Web 界面设计与评审见 [miusk-admin-ui](.agents/skills/miusk-admin-ui/SKILL.md)。

## 产品方向与路线图

产品方向、优先级与验收标准以 [ROADMAP.md](ROADMAP.md) 为单一来源，本文件不复刻其内容。

- 产品功能任务先读 ROADMAP.md；按依赖优先推进尚未完成的 P0，再考虑后续里程碑。
- 实现计划对应到具体里程碑；交付时对照验收标准核验，并说明已完成部分与差距。
- 发现任务、计划或实现与路线图冲突时先向用户指出，不要默默偏离。
- 以上约定不阻碍用户明确指定的任务与日常缺陷修复；遵循原生业务能力优先、OpenSubsonic 作为兼容层、不扩展非目标方向的原则。

## 环境与常用命令

[开发与发布](docs/development.md)涵盖源码构建、本地运行、镜像发布、接口和转码参数。曲库使用、服务器维护和插件开发见[文档目录](docs/README.md)。

首次检出后执行 `git submodule update --init --recursive`，确保 Gradle 和 Docker 构建能读取 `miusk-tagger` 源码。

- **JDK / Gradle**：JVM Toolchain 21（根目录通过 `sh ./gradlew` 执行构建与测试）。
- **Bun / 前端工作区**：Bun `1.5.0`（根目录 `package.json` 启用 Bun Workspaces，统一锁文件 `bun.lock`）。
  - `bun run dev:web`：启动 `apps/web`（默认 `0.0.0.0:3000`）
  - `bun run build:web`：构建 `apps/web` 纯静态 SPA → `apps/web/dist/`（含预压缩产物），并生成 `routeTree.gen.ts`
  - `bun run typecheck:web`：对 `@miusk/lyrics`、`@miusk/api-client` 与 `@miusk/web` 执行类型校验
  - `bun run test:web`：运行 `@miusk/web`、`@miusk/lyrics` 与 `@miusk/api-client` 测试
  - `bun run dev:desktop` / `bun run build:desktop` / `bun run pack:desktop` / `bun run dist:desktop`：桌面端本地开发、构建与 `electron-builder` 打包
  - `bun run typecheck:desktop` / `bun run test:desktop`：桌面端 `@miusk/desktop` 类型校验与单元测试
  - `apps/web/node_modules/.bin/tsc -p packages/shared/tsconfig.json`：校验 `@miusk/shared` 类型
  - `bash scripts/browser-smoke.sh`：隔离临时 Ktor + Web dist 的真实浏览器验收（`--skip-build` 复用产物；`--cross-origin` 验证跨源；`--web-url <url>` 对接本地 Workers 等外部静态源）
  - `bash scripts/desktop-smoke.sh`：隔离临时 Ktor（严格 CORS）+ 真实 Electron 的全链路桌面端验收（`--skip-build` 复用产物；`SMOKE_PASSWORD_STORE=basic` 验证仅内存回退）
- **IDE 运行配置**：`.idea/runConfigurations/` 已预置 `Web Dev` 与 `Miusk FullStack`（Compound：同时拉起 Ktor `EngineMain` 与 `Web Dev`）。
- **容器打包**：可通过 `sh ./gradlew buildFatJar` 校验 Fat JAR 构建，或使用 `docker build .` 构建容器镜像。

## 顶层目录结构

```text
Miusk/
├── AGENTS.md                            # 仓库总览（本文件）
├── ROADMAP.md                           # 产品方向、优先级与验收的单一来源
├── build.gradle.kts / settings.gradle.kts / gradle/libs.versions.toml
├── Dockerfile / Dockerfile.web / docker-compose.yml / .dockerignore / .env.example
├── wrangler.jsonc                       # Cloudflare Workers Static Assets 纯静态配置
├── vercel.json                          # Vercel 纯静态 SPA 托管配置（无 API 代理）
├── scripts/browser-smoke.sh             # 隔离真实浏览器验收脚本
├── scripts/desktop-smoke.sh             # 隔离真实 Electron 桌面端验收脚本
├── deploy/release/                      # 发布 Compose、低内存覆盖与备份脚本
├── package.json / bun.lock              # Bun Workspaces 根配置与统一锁文件
├── miusk-tagger/                        # 独立纯 Kotlin 音频标签引擎子模块
├── apps/
│   ├── desktop/                         # @miusk/desktop（见 apps/desktop/AGENTS.md）
│   └── web/                             # @miusk/web（见 apps/web/AGENTS.md）
├── packages/
│   ├── api-client/                      # @miusk/api-client（见 packages/api-client/README.md）
│   ├── lyrics/                          # @miusk/lyrics（见 packages/lyrics/README.md）
│   └── shared/                          # @miusk/shared（见 packages/shared/AGENTS.md）
└── src/                                 # Ktor 后端源码与测试（见 src/AGENTS.md）
```

## 跨模块关键约定

1. **前后端对接与部署**：
   - Ktor 提供原生 API 与 OpenSubsonic；生产 Web 是纯静态 Vite SPA，全部业务请求通过 `@miusk/api-client` 的 `MiuskClient` 直连用户确认的 Ktor 服务器，不再使用 SSR、Server Functions、Web BFF 或 HttpOnly Cookie 会话。
   - Bearer 访问令牌只保存在内存；Web 将轮换后的刷新令牌存入当前标签页的 `sessionStorage`，绑定服务器、账号和会话，用于刷新页面后恢复登录。桌面端不写 `sessionStorage`，而是由主进程经 `safeStorage` 异步加密写入 `session.json`（禁止明文落盘，无安全密钥环时仅保留在内存并提示用户）。服务器地址与设备 ID 保存在 `localStorage`；播放器队列与进度按服务器和账号另行留存。`api-client` 不直接读写浏览器存储。
   - 桌面端（`apps/desktop`）复用 `apps/web/dist` 与 `@miusk/api-client`，生产打包通过特权自定义协议 `miusk://app` 提供静态页面（强制忽略 `MIUSK_DESKTOP_DEV_URL`），并由主进程在探测兼容后仅对当前服务器的 `/api/v<major>/` 前缀做受控 CORS 适配；桌面 Bridge 契约统一维护在 `packages/shared/src/desktop.ts`。
   - 登录/注册页与静态域首次连接：默认探测同源，未配置时浏览器需在登录页填写并确认后端地址；`VITE_MIUSK_SERVER_URL` 只提供构建时默认值。跨源需配置后端 `MIUSK_CORS_ALLOWED_HOSTS`，HTTPS 页面不能直接访问 HTTP 局域网服务器。
   - 自托管 Web 镜像使用 Caddy 提供静态资源与 SPA 深链，并将同源 `/api/*` 透明反代到 Ktor；后端也可通过显式 `MIUSK_WEB_DIR` 可选托管同一份 `dist/`（默认关闭，保留 API-only `GET /`）。Cloudflare Workers 仅使用 Static Assets（`wrangler.jsonc`，无 API 中转），静态资源通过 `.assetsignore` 排除预压缩 sidecar 与敏感文件。Vercel 使用根目录 `vercel.json` 纯静态托管 `apps/web/dist`（跳过预压缩并移除 `.assetsignore`，仅 SPA 路由回退 `index.html`，同样无 API 代理）。
   - SSE 扫描进度、直连音频 Range、图片 Blob 与播放票据均由浏览器通过 `@miusk/api-client` 直接请求 Ktor；不要再添加 BFF/raw API route 代理层。
2. **音频标签引擎**：`miusk-tagger/` 为自研纯 Kotlin 零运行时依赖库，支持 MP3、FLAC、MP4/M4A、Ogg（Vorbis、Opus、FLAC）、AAC（ADTS）、WAV（含 RF64/BW64）与 DSF 的解析，支持标准 FLAC、MP3 与 RIFF WAV 的校验、备份与原子写回；已具备独立 Gradle 配置并按 Git Submodule 方式维护。
3. **音乐库与扫描**：`page.yomy.library` 负责本地曲库扫描、封面与歌词、元数据编辑与字段锁、SQLite FTS5 `trigram` 检索（1–2 字短词回退 `LIKE`）。收藏、歌单和播放记录在 `page.yomy.collection`，OpenSubsonic 路由在 `page.yomy.subsonic`。
4. **前端模块组织**：新增曲库、扫描、刮削、歌单、插件、播放器等业务模块优先按域聚拢在 `apps/web/src/features/<domain>/`，`routes/` 保持薄壳。
5. **契约一致性**：修改后端 DTO、枚举、错误码或审计事件时，须同步更新 `packages/shared/src/` 对应文件。
6. **环境变量同步**：新增后端配置项时，须同步更新 `src/main/resources/application.yaml`、`src/main/kotlin/page/yomy/config/AppConfig.kt`、`.env.example`、`Dockerfile`、`docker-compose.yml` 与 `deploy/release/` 对应配置。
7. **锁文件与镜像边界**：JS/TS 依赖统一在根目录 `bun install` 维护单一 `bun.lock`；`.dockerignore` 排除 `apps/`、`packages/`、`node_modules/`、`package.json`、`bun.lock` 等前端目录与产物，保留 `miusk-tagger/`。
