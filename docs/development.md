# 开发与发布

## 准备源码

在仓库根目录运行 `git submodule update --init --recursive`。本地构建和 Docker 构建都需要 `miusk-tagger`；[.gitmodules](../.gitmodules) 使用公开的 GitHub HTTPS 地址，CI 也不需要额外的 SSH 密钥。

## 本地构建与运行

后端使用 JDK 21，构建和运行 Fat JAR 均无需安装 Bun。

```bash
sh ./gradlew test          # 运行测试
sh ./gradlew build         # 构建项目
sh ./gradlew buildFatJar   # 生成可执行 Fat JAR: build/libs/miusk.jar
sh ./gradlew run           # 本地启动服务（默认 http://0.0.0.0:8080）
```

保持后端运行，在客户端仓库 [`miusk-client`](https://github.com/imyomy/miusk-client) 中启动 Web 服务（需要 Bun）：

```bash
cd ../miusk-client
git submodule update --init --recursive
bun install
bun run dev:web
```

打开 [Web 后台](http://localhost:3000)。开发服务器与后端不同源：首次打开登录/注册页时在「服务器地址」填写 `http://127.0.0.1:8080` 并点击「连接」，或启动前设置 `VITE_MIUSK_SERVER_URL=http://127.0.0.1:8080`。后端需通过 `MIUSK_CORS_ALLOWED_HOSTS` 允许该来源（默认 `*` 可放行无凭据的 Bearer 请求）。首次注册的用户为管理员。先创建后端的 `./volumes/music`（或通过 `MIUSK_MUSIC_DIR` 指定已有目录）并放入音乐，再在「曲库」页发起扫描；目录不存在时扫描会提示曲库根目录不可访问。启动时会创建默认曲库，扫描需手动触发。若仅供自己使用，可设置 `MIUSK_AUTH_ALLOW_REGISTRATION=false` 关闭后续注册。

访问令牌只保存在浏览器内存；Web 在当前标签页的 `sessionStorage` 保存轮换后的刷新令牌和对应的服务器、账号及会话标识，刷新页面后先恢复会话再加载受保护路由。不将令牌写入 `localStorage`、Cookie 或 URL。开启独立新标签页、主动退出或会话被撤销后仍需登录。恢复时优先使用当前标签页的服务器地址。支持 Web Locks 的浏览器会阻止多个页面同时使用同一会话，跨标签页只记录随机版本标识。

也可由 Ktor 自身可选托管构建产物：先在 `miusk-client` 中执行 `bun run build:web`，再以 `MIUSK_WEB_DIR=../miusk-client/apps/web/dist` 启动后端并访问 `http://localhost:8080`。未设置 `MIUSK_WEB_DIR` 时 `GET /` 保持原 `Miusk Server` 响应，不改变 API-only 行为；`MIUSK_WEB_DIR` 必须指向独立的 `dist` 目录（含 `index.html`），不要指向仓库根目录或数据目录。

### 桌面客户端（Electron）

`@miusk/desktop` 位于独立的客户端仓库 [`miusk-client`](https://github.com/imyomy/miusk-client)（`apps/desktop`），直接复用 `apps/web/dist` 与 `@miusk/api-client`。在 `miusk-client` 仓库根目录运行：

```bash
bun run dev:desktop        # 启动内置 Vite 并拉起 Electron（可用 MIUSK_DESKTOP_DEV_URL 指向外部开发服）
bun run build:desktop      # 构建 Web 静态产物并打包主进程/Preload 到 apps/desktop/dist/
bun run typecheck:desktop  # 桌面端类型检查
bun run test:desktop       # 桌面端单元测试
bun run pack:desktop       # 生成未压缩目录包（--dir）
bun run dist:desktop       # 按当前平台生成安装包（输出到 apps/desktop/release/）
```

- 生产打包通过特权自定义协议 `miusk://app` 加载内置页面，并强制忽略 `MIUSK_DESKTOP_DEV_URL`；主进程在确认服务器版本兼容后，仅对当前服务器的 `/api/v<major>/` 前缀开放受控 CORS 适配，切换或重置服务器时立即撤销。
- 刷新令牌不写入 `sessionStorage`，而是由主进程通过 Electron `safeStorage` 异步加密保存至 `userData/session.json`（权限 `0o600`），禁止明文落盘；无可用加密后端或 Linux 回退到 `basic_text` 时仅保存在进程内存并提示用户重启后重新登录。
- Linux 下若未显式传入 `--password-store`，且当前桌面环境不在 Chromium 原生白名单内（例如 `niri`、`Hyprland`、`Sway`、`i3`），主进程会在启动时检查当前活跃的 D-Bus session 服务并按 `org.freedesktop.secrets`（`gnome-libsecret`）> `org.kde.kwalletd6`（`kwallet6`）> `org.kde.kwalletd5`（`kwallet5`）自动选择安全后端；需要覆盖时可直接传 `--password-store=<backend>`。
- 桌面端可选环境变量：`MIUSK_SERVER_URL`（默认服务器地址）、`MIUSK_DESKTOP_DEV_URL`（仅开发态生效）、`MIUSK_DESKTOP_USER_DATA_DIR`（覆写数据目录）、`MIUSK_DESKTOP_DISABLE_TRAY=1`（禁用托盘）、`ELECTRON_OZONE_PLATFORM_HINT`（覆盖 Linux Ozone 平台提示）。更多细节见 `miusk-client` 中的 `apps/desktop/AGENTS.md`。

## Docker 部署与本地构建

根目录 `docker-compose.yml` 使用本地 `Dockerfile` 构建后端镜像，并拉取 `ghcr.io/imyomy/miusk-web` 作为 Web 容器镜像（Web 镜像源码与构建位于 [`miusk-client`](https://github.com/imyomy/miusk-client)）。后端 JSON/OpenSubsonic/SSE/Range 与 Web 的 Caddy 静态服务/同源 `/api/*` 反代在两个独立容器中运行，均以非 root 用户 `miusk` 启动。浏览器只访问 Web 容器并直连同一容器的 `/api/*`（由 Caddy 透明转发到 Ktor），不再经过 Node/SSR/BFF。音乐目录固定只读挂载，SQLite、封面原件、插件和缓存落在持久化目录。

本地源码 Compose 使用宿主机 bind 挂载，需按以下步骤准备：

1. 复制环境变量模板并按需修改：

```bash
cp .env.example .env
```

2. 准备挂载目录。默认挂载目录：

- `${HOST_MUSIC_DIR:-./volumes/music}` -> `/music`（只读）
- `${HOST_DATA_DIR:-./volumes/data}` -> `/data`
- `${HOST_PLUGINS_DIR:-./volumes/plugins}` -> `/plugins`
- `${HOST_CACHE_DIR:-./volumes/cache}` -> `/cache`

首次部署先创建音乐目录（如修改了 `HOST_*_DIR`，请相应调整路径）：

```bash
mkdir -p volumes/music
```

3. 构建镜像，再为尚不存在的默认数据目录创建空目录，并仅对本次成功新建的目录按构建出的镜像中 `miusk` 用户的实际 UID/GID 设置所有者（不带 `-R`；已存在路径及其符号链接会被跳过）：

```bash
docker compose build
IMAGE="miusk:latest"
MIUSK_UID="$(docker run --rm --entrypoint id "$IMAGE" -u miusk)"
MIUSK_GID="$(docker run --rm --entrypoint id "$IMAGE" -g miusk)"
for dir in volumes/data volumes/plugins volumes/cache; do
  if mkdir "$dir" 2>/dev/null; then
    sudo chown "$MIUSK_UID:$MIUSK_GID" "$dir"
  else
    echo "skip existing or uncreatable $dir; check permissions manually"
  fi
done
```

容器以非 root 用户 `miusk` 运行，其 UID/GID 由构建环境分配，不应写死。常规 Linux Docker（bind mount、非 rootless）中 `/data` 不可写会导致 SQLite 报错 `SQLITE_CANTOPEN: Unable to open the database file` 并反复退出；`/plugins`、`/cache` 也需可写。已有目录请先核对内容和权限，不要递归修改。

4. 启动服务：

```bash
docker compose up -d
```

本地 Compose 同样默认只绑定 `127.0.0.1`（Web `${MIUSK_WEB_PORT:-3000}`、后端 `${MIUSK_PORT:-8080}`），且 `.env.example` 默认 `MIUSK_AUTH_ALLOW_REGISTRATION=false`。需要局域网访问时明确设置 `MIUSK_WEB_BIND=0.0.0.0` / `MIUSK_BACKEND_BIND=0.0.0.0`，并先在仅本机可访问时完成管理员注册。Web 容器内的 Caddy 以 `MIUSK_API_UPSTREAM=miusk:8080` 在 Compose 网络内转发 `/api/*` 到后端，不提供 BFF 或 Cookie 会话。外部 HTTPS 反代接入 Web 时应按[远程访问](operations.md#客户端地址与-https-反代)设置 `MIUSK_WEB_TRUSTED_PROXIES` 与后端 `MIUSK_TRUSTED_PROXIES`，保留真实客户端 IP 边界。若改用独立部署的静态 Web（例如 Cloudflare Workers 或手工托管 `dist/`），第一次连接时需在登录页选择后端地址；跨源访问需配置后端 CORS。

### 发布镜像与 GHCR

发布使用两个独立生产镜像，均发布 `linux/amd64` 与 `linux/arm64`：

- `ghcr.io/imyomy/miusk`：Ktor 后端（Fat JAR + FFmpeg）
- `ghcr.io/imyomy/miusk-web`：基于 Caddy 的非 root 纯静态 Web 服务，服务预压缩 `dist/`、SPA 深链与 `/healthz`，并把 `/api/*` 透明反代到后端（`Caddyfile`；无 Node/SSR 运行时）

发布标签使用固定版本（例如 `0.1.0-alpha.1`）和预发布滚动标签 `alpha`，**不会**更新或覆盖 `latest`。这些标签仍可能随着同一版本重新发布而指向新的镜像；需要严格固定镜像时请记录并使用实际镜像 digest。GHCR 包默认可能是私有的：安装前在 GitHub 对应 package 的 Settings 中把可见性改为 Public，或先登录有 `read:packages` 权限的令牌：

```bash
export GHCR_USER=your-github-username
export GHCR_TOKEN=your-token
echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
```

## 发布流程

在 GitHub 创建并发布预发布（例如 `gh release create v0.1.0-alpha.1 --prerelease --title ... --notes ...`）后，后端 [release 工作流](../.github/workflows/release.yml)自动执行：

1. 用支持 SHA-256 Git 仓库的 `actions/checkout@v7.0.1` 检出主仓与公开子模块 `miusk-tagger`，运行子模块锁校验、独立构建测试与主工程 `test buildFatJar`；
2. 从检出的提交读取 OCI revision，构建并推送固定版本多架构后端镜像 `ghcr.io/imyomy/miusk`；
3. 在 AMD64 runner 上按 digest 拉取后端镜像，执行 [`.github/scripts/smoke-release.sh`](../.github/scripts/smoke-release.sh) 验证 `/health`、`/api/info`、注册/令牌续期、真实扫描、播放票据 Range、日志脱敏、登出失效与 `backup.sh` 备份恢复边界；
4. 发布任务按队列串行执行。冒烟测试通过后，数字编号的 Alpha 版本才更新 `ghcr.io/imyomy/miusk:alpha` 标签，旧版本重跑会跳过更新；
5. 上传 `docker-compose.yml`、`docker-compose.low-memory.yml`、`env.example` 和 `backup.sh` 到同一个 Release，重复执行使用 `--clobber`。

Web 容器镜像 `ghcr.io/imyomy/miusk-web` 由客户端仓库 [`miusk-client`](https://github.com/imyomy/miusk-client) 的独立发布工作流构建推送。工作流顶层只有 `contents: read`，镜像任务额外仅授予 `packages: write`，附件任务仅授予 `contents: write`，不持久化 checkout 凭据。`verify.yml` 同样使用 `actions/checkout@v7.0.1`，仅校验后端与公开子模块 `miusk-tagger`。

## 已集成的基础插件与能力

| 模块 / 插件 | 说明 |
| --- | --- |
| **OpenAPI + Swagger UI** | 使用 Ktor 3.6 原生 OpenAPI 编译器插件自动分析路由并暴露 `/openapi` 与 `/swagger`（可通过 `MIUSK_OPENAPI_ENABLED` 开关） |
| **ContentNegotiation (`kotlinx-json`)** | 统一 JSON 序列化/反序列化 |
| **StatusPages** | 统一异常捕获与结构化 JSON 错误响应（含 `requestId`） |
| **CallId + CallLogging** | `X-Request-Id` 透传/生成，接入 Logback MDC，自动过滤 `/health` 探针日志 |
| **CORS** | 支持通过环境变量配置允许的来源与凭据，放行 `Range` 与响应头暴露 |
| **DefaultHeaders** | 注入基础安全响应头（`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy` 等） |
| **PartialContent** | 原文件播放支持 HTTP `Range` 分段读取 |

## 基础端点

| 路径 | 方法 | 说明 |
| --- | --- | --- |
| `/` | `GET` | 服务标识响应 |
| `/health` | `GET` | 健康检查（JSON，供 Docker / 负载均衡探针使用） |
| `/api/info` | `GET` | 公开服务器标识与原生 API 主版本声明，供客户端探测 |
| `/openapi` | `GET` | OpenAPI 3.1 JSON 规范文档（默认开启） |
| `/swagger` | `GET` | 交互式 Swagger UI（默认开启） |

## 服务器探测与版本兼容

`GET /api/info` 是公开、稳定、无需凭据的探测入口，返回最小服务标识与原生 API 支持的主版本列表，不依赖发布版本或 OpenAPI 版本，也不包含账号、配置或路径等私有数据：

```json
{"service":"miusk","nativeApi":{"supportedMajorVersions":[1]}}
```

- 客户端输入服务器基址后，必须向 `{基址}/api/info` 发实际请求，并保留反向代理子路径（例如 `https://example.com/music` 探测 `https://example.com/music/api/info`）。
- 基址必须是绝对的 `http:` 或 `https:` URL，不得包含用户信息、查询串或片段。探测请求只发送 `GET` 与 `Accept`，使用 `credentials: "omit"`（不发送 Cookie），不带 `Authorization`，并使用 `redirect: "manual"`，不跟随任何跨站重定向。整个探测（包括旧服二次确认和响应正文读取）共享一个总超时预算。
- `compatible` 仅表示公开探测声明了共同的原生 API 主版本，不等于 TLS 证书、服务器身份或管理员已被用户信任。调用方仍需让用户确认服务器地址/证书并隔离账号，不能仅凭探测结果自动信任服务器或发送凭据。
- `@miusk/api-client` 的 `probeServer` 在运行时校验响应结构，返回明确状态，不静默回退到旧接口或忽略探测失败：
  - `compatible`：客户端支持的主版本（当前 `1`）与服务端列表有交集，返回选中的最高共同主版本。
  - `incompatible`：没有共同主版本，返回双方支持列表，由调用方提示升级客户端或服务端。
  - `unsupported`：`missing-probe` 表示探测失败但 `GET {基址}/` 仍返回 `Miusk Server`（缺失探测的旧版 Miusk）；`not-miusk` 表示目标不是 Miusk；`redirect` 表示遇到重定向而未跟随；`invalid-response` 表示响应不是合法探测结构或返回非预期 HTTP 状态。
  - `network-error`：DNS、连接、TLS、超时、浏览器 CORS 或混合内容等原因导致请求未完成；保留原因提示，不伪装为兼容。
- 兼容升级：向后兼容变更保持原生 API 主版本 `1`，双方无需改动；破坏性变更时服务端在 `supportedMajorVersions` 中加入新主版本，新客户端也声明对应主版本。`/api/info` 响应字段只做兼容性追加，不删除或改名现有字段；旧客户端遇到不支持的版本得到 `incompatible`，不得尝试猜测或降级。`/openapi`、`/health` 与 OpenSubsonic `/rest` 不替代该探测约定。

`@miusk/api-client` 在探测兼容后提供单服务器会话客户端（`connectMiuskServer` / `MiuskClient`）：仅在成功探测兼容后允许登录，内存持有令牌，按 `expiresIn` 或 401 单次刷新并最多重试一次，校验续期用户与会话不变，登出区分远端失败并在访问令牌过期时续期撤销，`dispose()` 仅本地作废旧实例（远程注销需先 `logout()`）。接入方式、错误语义与安全边界见 [`miusk-client/packages/api-client/README.md`](https://github.com/imyomy/miusk-client/blob/main/packages/api-client/README.md)；在 `miusk-client` 仓库中可通过 `bun run typecheck:api-client`、`bun run test:api-client` 校验，真实 Ktor 隔离冒烟为 `bash packages/api-client/scripts/smoke-ktor.sh`。

## 原生 API：账号、设备与会话

客户端以 `/api/v1` 为前缀，使用 `/openapi` 或 `@miusk/shared` 的类型。受保护请求携带 `Authorization: Bearer <accessToken>`。`/rest` 使用独立的 OpenSubsonic 应用密码或 API Key。遇到原生 API 错误时按 `code` 处理，`message` 用于说明，排查问题时保留 `requestId`。

- `POST /auth/register` 和 `POST /auth/login` 可在 JSON 中传 `deviceId`，例如 `"3779d531-85af-4346-b0fd-e10d332c6809"`。客户端为每个安装实例随机生成一次 UUID，后续登录复用。格式错误返回 400。旧客户端可省略，服务端保留未知状态，不根据 IP 或 User-Agent 合并设备。
- `GET /auth/sessions` 只列出当前账号的有效会话。按 `(userId, deviceId)` 区分设备，同一设备可以有多个会话。`id` 标识单次会话，`isCurrent` 标识本次请求使用的会话。刷新令牌保留会话；改密会替换会话并保留当前设备。设备 ID 由客户端提供，不参与鉴权和吊销判断。
- Web 使用 `@miusk/api-client` 的 Bearer 会话与标签页会话恢复。用户选择的服务器地址与按服务器隔离的 `deviceId` 保存在 `localStorage`，播放器队列与进度也按服务器和账号保存在 `localStorage`。清除站点存储或移除设备 ID 后再次登录会生成新值。
- `POST /auth/refresh` 轮换刷新令牌但保留同一会话与设备。旧刷新令牌被重放时返回 401 `INVALID_REFRESH_TOKEN` 并吊销该会话，此后该会话的访问令牌返回 401 `UNAUTHORIZED`。刷新本身不会吊销现有访问令牌，当前访问令牌在会话有效期内到期前仍可用；客户端应尽快改用新返回的访问令牌。
- `POST /auth/logout` 立即吊销当前会话：该访问令牌返回 401 `UNAUTHORIZED`，刷新令牌返回 401 `INVALID_REFRESH_TOKEN`，其他设备和其他账号不受影响。`DELETE /auth/sessions/{id}` 只能吊销当前账号自己的会话，成功返回 200；不存在或属于其他账号返回 404 `SESSION_NOT_FOUND`，并同样使该会话的访问与刷新令牌失效。`POST /auth/sessions/revoke-others` 只保留当前会话。
- 改密和管理员重置密码会递增用户令牌版本并吊销该用户全部会话，旧访问令牌返回 401 `UNAUTHORIZED`，旧刷新令牌返回 401 `INVALID_REFRESH_TOKEN`；改密响应会为当前设备签发新会话。
- 缺少或无效访问令牌返回 401 `UNAUTHORIZED`；参数错误返回 400 `VALIDATION_ERROR` 或 `BAD_REQUEST`。错误响应统一为 `ApiErrorResponse`（`code`、`message`、`requestId`），加载与写操作按状态码和 `code` 分支，不依赖错误文案。

## 部署边界：静态 Web、跨源 CORS、HTTPS 与局域网

Web 管理后台是纯静态 Vite SPA，全部业务请求由浏览器经 `@miusk/api-client` 的 `MiuskClient` 直连用户确认的 Ktor 服务器，不使用 SSR、Server Functions、Web BFF 或 HttpOnly Cookie。`/api/info` 探测成功仅表示原生 API 主版本兼容，不代替用户确认服务器身份。

- **同源部署**（Ktor 自身通过 `MIUSK_WEB_DIR` 托管 `dist/`，或 Caddy/Nginx/反向代理把静态 Web 与 `/api/*` 放在同一源）：无跨源限制，探测、媒体 Range、封面与 SSE 都可同源直连；这是自托管验收的首选路径。Ktor 托管默认关闭，显式 `MIUSK_WEB_DIR` 才启用，且不服务 `/api`、`/rest`、`/health`、`/openapi`、非 GET 或缺失静态资源的 HTML 回退。
- **独立/跨源静态部署**（静态域与 Ktor 源不同，包括 Cloudflare Workers Static Assets、独立 Caddy/Nginx 静态站）：静态域只托管 Web `dist/`，不提供 API 中转；浏览器第一次打开登录/注册页时默认探测同源失败属于正常现象，需在页面「服务器地址」填写并确认 Ktor 地址（或通过 `VITE_MIUSK_SERVER_URL` 提供构建时默认值）。服务端必须通过 CORS 允许该 Web 来源及所需请求头；默认 `MIUSK_CORS_ALLOWED_HOSTS=*` 可放行无凭据的探测和 Bearer 请求，但建议显式列出可信来源以收紧权限。Bearer 鉴权不依赖 Cookie，无需开启 `MIUSK_CORS_ALLOW_CREDENTIALS`；若确实要启用跨源 Cookie，必须使用明确来源并设置 `MIUSK_CORS_ALLOW_CREDENTIALS=true`，不能配合 `*`。浏览器会因 CORS 预检或响应头缺失把探测报为 `network-error`，调用方应提示部署者检查 CORS 配置，不得当作兼容或默默改用代理回退。
- **Cloudflare Workers Static Assets**：[`miusk-client`](https://github.com/imyomy/miusk-client) 根目录的 `wrangler.jsonc` 仅配置静态 `assets`（目录 `apps/web/dist`、`not_found_handling: single-page-application`），不提供 Worker 脚本或 API 代理；`public/.assetsignore` 会排除 `*.br`/`*.gz` 等预压缩 sidecar、source map、环境文件、密钥和数据库等敏感内容。部署前自行确认仅上传静态 `dist/`；本地需在 `miusk-client` 仓库中用 Node.js 运行 Wrangler（Bun 运行时下 `--local` 转发会返回 503）：`npx wrangler dev --config wrangler.jsonc --local --live-reload=false --persist-to <tmp> --ip 127.0.0.1 --port <port>`，再用 `bash scripts/browser-smoke.sh --web-url http://127.0.0.1:<port> --skip-build` 做真实浏览器跨源/深链验收。该静态域下的 `/api/*` 不会代理到 Ktor，必须由浏览器选择后端地址。
- **Vercel**：[`miusk-client`](https://github.com/imyomy/miusk-client) 根目录的 `vercel.json` 同样只托管 `apps/web/dist`，`buildCommand` 跳过 `precompress.mjs` 并移除 Cloudflare 专用的 `.assetsignore`；`rewrites` 仅把 SPA 前端路由回退到 `index.html`（排除 `/api`、`/rest`、`/health`、`/openapi`、`/swagger`、`/assets` 与根路径静态文件），没有任何 API 代理。部署后同样需在登录页选择后端地址并配置后端 CORS。
- **HTTPS 与混合内容**：HTTPS 页面访问 `http://` 局域网服务器受浏览器混合内容与私有网络访问策略限制，常见浏览器会拦截并在探测中表现为 `network-error`（不同浏览器/上下文可能放行回环地址或要求权限提示，不能假定必然可用）。要求可靠访问时，应通过浏览器信任证书的 HTTPS 反向代理暴露服务器，或直接使用 Electron 桌面端（`miusk://app` 配合主进程受控 CORS 适配）；不得把页面或请求静默降级到 HTTP，自签名证书也需由浏览器/设备显式信任。
- **局域网访问**：直接运行后端时 `MIUSK_HOST` 默认 `0.0.0.0`（已监听所有网卡）；Docker Compose 中容器内仍监听 `0.0.0.0`，但宿主机端口由 `MIUSK_BACKEND_BIND` 控制，默认只映射 `127.0.0.1`，需局域网访问时显式改为 `0.0.0.0`。同时放通防火墙，并使用其他设备可达的 IP/主机名与匹配证书的地址。不要把只在服务器本机有效的 `localhost` 配给远程客户端；失败按 `network-error` 提示检查绑定、网络、浏览器策略与证书。
- **部署限制**：同一标签页刷新可恢复有效会话，换设备或清除站点存储后需重新登录；多个 Ktor 实例间播放票据不共享，需粘性会话或由客户端重新申请；反向代理/CDN 需自行脱敏 `/api/v1/playback/` 路径并避免缓存私有音频/票据（Caddy 配置已禁用访问日志并过滤运行时日志中的 URI/凭据）。

## 直连媒体、扫描 SSE 与播放票据

独立 Web/Electron 使用 `@miusk/api-client` 直接请求用户选择的服务器。客户端固定端点并只拼接已规范化的基址，不接受任意 URL，所有请求使用 `credentials: "omit"`、`redirect: "manual"`、`cache: "no-store"`，禁止 Cookie 与重定向，Bearer 令牌只放在 `Authorization` 头，不进入 URL 或查询串。

- 音频：`requestTrackAudio(trackId, { method, range, query, signal })` 请求 `GET`/`HEAD /api/v1/tracks/{id}/stream`，返回原始流式 `Response`，原样保留 200/206/304/416 等状态与 `Content-Range`、`ETag`、`X-Miusk-Delivery` 等响应头。`query` 使用 `AudioStreamQuery`，是否转码由服务端协商。
- 封面：`requestArtwork(artworkId, { method, size, ifNoneMatch, signal })` 请求 `GET`/`HEAD /api/v1/artworks/{id}`，`size` 仅支持 `128` 或 `384`，支持 `ETag` 条件请求并保留 304。
- 扫描 SSE：`openScanEvents({ libraryId, signal })` 请求 `GET /api/v1/libraries/scans/events`，返回原始流式 `Response`。浏览器 `EventSource` 无法设置 `Authorization`，调用方需用 `response.body.getReader()` 和 `TextDecoder` 按 SSE 空行分帧读取：解析 `event: snapshot`（当前活动扫描快照）与 `event: scan_progress`（含 `id:` 与 `data:` JSON 事件），忽略 `:` 开头的心跳注释。重连时重新调用即可获取新快照，离开或切换账号时 `cancel()` 并 abort。
- 以上方法在访问令牌到期或收到 401 时单飞续期并最多重试一次；终态 401 清除会话并返回 `MiuskApiError`。登录切换账号、登出与 `dispose()` 会中止该会话的在途请求及已返回的流式响应体，旧流停止读取，不能跨账号继续传输。调用方 `AbortSignal` 中止以 `ABORTED` 失败。

### 原生播放票据

浏览器 `HTMLAudioElement` 无法为 `<audio src>` 附加 `Authorization` 头，因此提供可选票据：

- `POST /api/v1/tracks/{id}/playback-ticket` 需要正常登录（Bearer）和 `LIBRARY_READ` 权限，且曲目可解析。返回 201 `PlaybackTicketResponse`：`{ "ticket": "短时随机不透明字符串", "expiresAt": 毫秒时间戳 }`。客户端用私有基址拼接 `{baseUrl}/api/v1/playback/{ticket}`，不信任或接受服务端返回的其他 URL。URL 只含票据，不含登录令牌或查询串。
- `GET` 或 `HEAD /api/v1/playback/{ticket}` 为专用接口，仅提供原文件音频并复用 `deliverAudio` 的 Range、ETag 与源文件一致性检查；不校验也不接受 `format`、`maxBitRate`、`timeOffset`、`verify` 等参数，不能借票据触发转码、摘要或其他管理接口，票据本身也不能作为 Bearer 访问任何 `/api/v1/*` 接口。票据签发响应及播放响应（含 HEAD、206 Range 与 416）统一使用 `Cache-Control: private, no-store`，不沿用普通音频的 `private, max-age=3600`，普通音频缓存语义保持不变。
- 票据绑定曲目、用户与登录会话，默认有效期 120 秒；服务端使用进程内有界存储（最多 1024 条，过期清理并淘汰最旧记录）。每次 GET/HEAD 都重新校验票据未过期、绑定会话仍存在且未吊销/未过期、账号仍启用且当前仍具备 `LIBRARY_READ`；登出、撤销会话、改密、禁用账号或权限变化后，后续请求返回 401 `PLAYBACK_TICKET_INVALID`（缺少权限为 403 `FORBIDDEN`）。过期票据不能续期，需重新调用 `createPlaybackTicket`（`POST /api/v1/tracks/{id}/playback-ticket`）；客户端应保存 `expiresAt`，在到期前或遇到 401/403/404 时重新申请并更新音频源。
- 票据存储不持久化，单进程有效；重启后旧票据立即失效，多实例/负载均衡部署若请求可能落到其他实例，需要粘性会话或由客户端重新申请，未实现跨实例共享存储。
- 日志脱敏：服务端 `CallLogging` 将 `/api/v1/playback/{ticket}` 统一记录为 `/api/v1/playback/<redacted>`，票据不写入应用日志；客户端也不记录票据。但票据位于 URL 路径，反向代理、CDN、浏览器历史或崩溃转储仍可能各自记录，部署时应对该路径配置脱敏，并避免把票据放入查询串、分享链接或长期缓存。
- 已发流边界：过期或吊销只阻止后续连接与 Range 请求；已经开始发送的响应字节、客户端/中间代理已缓存或已缓冲在媒体元素中的内容不会被追回。票据用于限制媒体 URL 的暴露时间与授权范围，不是 DRM，也不能替代 TLS。
- 原生 JWT/刷新令牌与 OpenSubsonic 协议路径不变；票据逻辑仅在原生曲库路由中新增，不参与 OpenSubsonic 鉴权。

## 曲库引用

收藏、歌单和播放记录使用服务端返回的实体 ID。曲目在同一音乐库、同一路径更新标签时沿用 ID。扫描整个音乐库时，只有消失路径与新增路径的快速哈希能一对一匹配，才按移动处理。多个相同副本、跨库移动、同时改名并改变文件内容时，客户端不能假定 ID 延续。快速哈希仅用于扫描匹配，不能证明音频字节完全一致。

通过 `/albums/{id}/profile`、`/artists/{id}/profile` 修改专辑标题或艺术家姓名时保留实体 ID。同名实体可以独立存在。修改曲目的专辑归属或署名可能把它移到另一个实体；不要用显示名称关联收藏。

## 原生分页与聆听历史

曲目、专辑、艺术家列表使用 `limit`（默认 50，上限 200）和从 0 开始的 `offset`。最近和常听列表默认 20、上限 100。按响应中的实际页大小翻页。`limit` 须为正整数，`offset` 和历史游标 `after` 须为非负整数，错误返回 400 `VALIDATION_ERROR`。

`POST /api/v1/plays/history` 接收 `PlayBatchRequest`，一次原子提交 1–200 条，按输入顺序返回 `PlayBatchResponse.items`。每条代表一次已确认的播放。示例：

```json
{
  "source": "NATIVE",
  "events": [
    {"eventId":"offline-17","trackId":"替换为曲目ID","playedAtMs":1704067200000,"timeZone":"America/Los_Angeles","listenedMs":12000}
  ]
}
```

- 在播放时保存事件 ID（1–96 位英文字母、数字、`-`、`_`）、发生时间（Unix 毫秒）与当时的时区。重试沿用 ID；同账号首次成功写入的时区、日期和时长保持不变。复用 ID 但更改曲目或发生时间返回 409 `PLAY_EVENT_CONFLICT`。未知曲目返回 404 `TRACK_NOT_FOUND`，整批回滚。
- 客户端可在批次中传入播放时的账号 ID `expectedUserId`。Web 始终传入，避免其他标签页切换账号后误写。与当前登录账号不符时整批返回 403，写入账号始终由认证会话决定。
- `source` 可为 `WEB`、`NATIVE` 或空；设备来自登录会话。`listenedMs` 是实际聆听毫秒数，可为 0，未知留空。按事件计次，时长只累加已知值。按 `localDate` 归入日历月、年和周一开始的 ISO 周；示例归入 2023-12-31。未报告时区时日期为空，不能分配到日历周期。
- `GET /api/v1/plays/history?after=0&limit=100` 返回 `PlayHistoryPage`（上限 200）。按账号内写入序号升序返回；处理完每页后保存 `nextAfter`，`hasMore` 为真时继续拉取。迟到事件排在新游标之后，日期仍按播放时间计算。曲目清理后保留事件。历史明细和批量上报的响应按查询时的曲库返回 `albumId` 和去重后的 `artistIds`（仅 `ARTIST` 署名）。曲目移除后两者分别为 `null` 和空数组。曲库归属变更不会产生新游标，复算时需重新读取明细。
- 兼容入口 `/api/v1/scrobble` 与 `/rest/scrobble` 共用历史写入。提供时间时按账号、曲目、毫秒时间去重；缺少时间时保留未知，无法可靠区分重试和新播放。`submission=false` 不计次。没有已知播放时间的曲目和专辑不进入最近播放，但计入常听，常听列表的 `lastPlayedAt` 此时为空。旧历史保留原时间，无法确认的设备、来源、日期和时长为空。

### 周、月、年聆听报告

`GET /api/v1/plays/reports?granularity=WEEK&period=2026-W53&limit=10` 需要 `LIBRARY_READ`，仅统计当前账号。必填的 `granularity` 不区分大小写，`period` 须严格匹配下表。榜单各自默认取 10 项，`limit` 为正整数，超过 50 按 50 处理。参数错误返回 400 `VALIDATION_ERROR`。

| granularity | period 示例 | 日期范围（含首尾） | buckets |
| --- | --- | --- | --- |
| WEEK | 2026-W53 | 2026-12-28 至 2027-01-03 | 周一至周日逐日 |
| MONTH | 2024-02 | 2024-02-01 至 2024-02-29 | 逐日 |
| YEAR | 2024 | 2024-01-01 至 2024-12-31 | 逐月 |

`ListeningReportResponse` 返回周期键和起止日期、`summary`、补齐空日期的 `buckets`、`topTracks`、`topAlbums`、`topArtists`、`sources`、`devices`，以及按新到旧排列的非空周期 `availablePeriods`。仅使用已保存的 `localDate`。所有年度的播放次数之和加一次账号级 `unattributedPlayCount` 即为历史总数。

每组的 `playCount` 包含未知时长的播放，`knownDurationPlayCount` 包含零时长，`totalListenedMs` 只累加已知值。榜单按次数、已知总时长降序，再按实体 ID 升序。合作曲目每位艺术家各计一次，艺术家次数之和可能高于总次数。已移除曲目仍计入曲目榜，`track` 为空。

## 配置项

主要环境变量（默认值见 `src/main/resources/application.yaml` 与 `.env.example`）：

- `PORT` / `MIUSK_HOST`：后端监听端口与地址。Compose 用 `MIUSK_PORT` 设置宿主机映射端口
- `MIUSK_MUSIC_DIR`、`MIUSK_DATA_DIR`、`MIUSK_PLUGINS_DIR`、`MIUSK_CACHE_DIR`：数据目录
- `MIUSK_WEB_DIR`：可选的 Web 构建 `dist/` 目录；留空关闭同源静态托管并保留原 API-only `GET /`
- `MIUSK_CORS_ALLOWED_HOSTS`、`MIUSK_CORS_ALLOW_CREDENTIALS`：CORS 规则（独立静态域首次连接必需）
- `MIUSK_OPENAPI_ENABLED`：是否暴露 `/openapi` 与 `/swagger`
- `MIUSK_AUTH_ALLOW_REGISTRATION`：初始化后是否继续开放注册；发布 Compose 默认 `false`
- `MIUSK_SCAN_CONCURRENCY`、`MIUSK_SCAN_BATCH_SIZE`、`MIUSK_SCAN_MISSING_GRACE_HOURS`：扫描并发数、入库批量和缺失文件清理宽限期
- `LOG_LEVEL`：Logback 日志级别
- `MIUSK_VERSION`：发布镜像标签与 Compose 默认固定版本，以发布附件为准
- `MIUSK_WEB_BIND`、`MIUSK_WEB_PORT`：Web 宿主机绑定地址与端口（默认 `127.0.0.1:3000`）
- `MIUSK_BACKEND_BIND`、`MIUSK_PORT`：发布 Compose 后端宿主机绑定地址与端口（默认 `127.0.0.1:8080`）
- `MIUSK_API_UPSTREAM`：Web Caddy 反代目标；Compose 内为 `miusk:8080`
- `MIUSK_WEB_TRUSTED_PROXIES`：Web Caddy 信任的外部反代 IP（逗号分隔，严格取最右已验证 `X-Forwarded-For`）；`MIUSK_TRUSTED_PROXIES` 设置后端信任的 Web 容器 IP
- `VITE_MIUSK_SERVER_URL`：构建/开发时默认后端地址，未设置时浏览器默认探测同源并可在登录页切换

## 真实浏览器验收

同源与跨源部署可使用 [`miusk-client`](https://github.com/imyomy/miusk-client) 中的隔离浏览器脚本（默认自动探测同级目录 `../Miusk` 构建并启动临时 Ktor，也可通过 `MIUSK_SERVER_DIR` / `MIUSK_SERVER_JAR` 指定后端；不读取真实数据、不输出凭据）：

```bash
# 在 miusk-client 仓库根目录执行
bash scripts/browser-smoke.sh                      # 构建并验证 Ktor MIUSK_WEB_DIR 同源托管
bash scripts/browser-smoke.sh --skip-build         # 复用已有 dist 与 Fat JAR
bash scripts/browser-smoke.sh --cross-origin       # 独立静态源 + Ktor 跨源 CORS
bash scripts/browser-smoke.sh --web-url http://127.0.0.1:8787 --skip-build
```

脚本通过 Playwright 启动 Chromium，运行前需在 `miusk-client` 中执行 `bunx playwright install chromium`，或通过 `CHROME_BIN` 指定系统 Chrome/Chromium 可执行文件。验证内容涵盖静态资源/深链、首次连接与服务器选择、刷新恢复会话、登出后刷新仍保持登出、扫描进度流、元数据编辑、WAV 写回及票据音频播放；`--web-url` 只接受本机回环 HTTP(S) 根源（可对接 Wrangler 本地 dev）。固定 `MIUSK_BROWSER_SMOKE_BACKEND_PORT` 若已被占用会在启动前拒绝。

### 真实桌面端验收（Electron）

桌面客户端可使用 [`miusk-client`](https://github.com/imyomy/miusk-client) 中隔离的真实 Electron 验收脚本（启动严格 CORS 的临时 Ktor 服务器与临时 `userData`，默认探测 `../Miusk` 或由 `MIUSK_SERVER_DIR` / `MIUSK_SERVER_JAR` 指定后端）：

```bash
# 在 miusk-client 仓库根目录执行
bash scripts/desktop-smoke.sh                                          # 构建并执行完整桌面端验收
bash scripts/desktop-smoke.sh --skip-build                             # 复用已有 apps/desktop/dist 与 Fat JAR
SMOKE_PASSWORD_STORE=basic bash scripts/desktop-smoke.sh --skip-build  # 验证无安全密钥环时的仅内存回退
```

脚本覆盖 `miusk://app` 沙箱启动、严格 CORS 下的服务器探测与连接、管理员注册、原生前进/后退导航、加密会话跨重启恢复（或 `basic_text` 下仅内存会话）、SSE 扫描、元数据编辑、真实音频播放与 Linux MPRIS 元数据推送、播放上报 `NATIVE` 来源与设备标识、快捷键、桌面设置持久化、登出清理及损坏会话文件提示恢复。

## 原生与 OpenSubsonic 音频播放

`GET` 或 `HEAD /api/v1/tracks/{id}/stream`、`/rest/stream` 和 `/rest/stream.view` 默认发送原文件，支持 HTTP Range。客户端确认无法解码或用户主动选择后，再传入转码参数。浏览器经 `@miusk/api-client` 或播放票据直接请求 `/api/v1/...`；Caddy/同源反代会原样转发参数、Range、SSE 与响应头。类型见 `AudioStreamQuery` 和 `AudioDeliveryHeaders`。

| 参数 | 行为 |
| --- | --- |
| `format=raw` | 始终直出，忽略码率和转码偏移 |
| `format=mp3` 或 `format=opus` | 输出 MP3 或 Ogg Opus。源格式和码率已符合要求且没有偏移时，直接发送原文件 |
| `maxBitRate` | 单位为 kbps，0 表示不限制。仅要求限速时，超出上限或码率未知才转码，优先选 MP3 |
| `timeOffset` | 从指定的整数秒开始转码。支持时服务器声明 `transcodeOffset` v1 |
| `verify=sha256` | 按需读取完整源文件，返回小写十六进制 `X-Miusk-Source-SHA256`。大文件有额外读取开销，建议校验时单独请求一次 HEAD |

`X-Miusk-Delivery` 为 `original` 或 `transcoded`。转码时 `Content-Type` 给出输出格式，`X-Miusk-Bitrate-Kbps` 给出目标码率，服务器记录源文件 ETag、目标格式、码率与偏移。HEAD 只协商，不启动编码器。原生请求参数错误返回 400；格式或编码器不可用返回 406 `AUDIO_QUALITY_UNAVAILABLE`；编码器繁忙或启动失败返回 503 `AUDIO_TRANSCODE_FAILED`。不会改发另一种音质。

校验请求不使用响应缓存。原文件的摘要与各分段在同一请求内使用同一个文件句柄。计算摘要或启动转码时检测到源文件替换，原生接口返回 409 `AUDIO_SOURCE_CHANGED`，请重新请求。

校验时把本地文件和完整原始响应分别计算 SHA-256，与源摘要比较。分段响应须先按顺序拼回完整文件。转码流的摘要头仍指向输入文件，不能拿转码结果直接比较。摘要不一致时重新检查文件版本，不能认定副本可用。同源校验不保证客户端解码和输出设备全链路无损。

转码默认使用 192 kbps，目标范围为 8–320 kbps，MP3 取不超过上限的可用档位。转码流按需生成，使用 `timeOffset` 跳转，不提供字节范围或预估长度。下载原文件可使用 `/rest/download` 或 `/rest/download.view`。

Docker 镜像包含 FFmpeg。本地运行可用 `MIUSK_FFMPEG_PATH` 指定可执行文件，默认从 PATH 查找 `ffmpeg`。启动时检测 `libmp3lame` 和 `libopus`。通过 `MIUSK_TRANSCODE_CONCURRENCY` 控制同时转码数，默认 2，设为 0 可关闭。编码器不可用或名额已满时，需转码的请求返回 Subsonic 错误，原文件播放和下载仍可用。
