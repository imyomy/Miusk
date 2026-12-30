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

保持后端运行，在另一个终端从仓库根目录启动 Web 服务（需要 Bun）。

```bash
bun install
bun run dev:web
```

打开 [Web 后台](http://localhost:3000)，首次注册的用户为管理员。先创建后端的 `./volumes/music`（或通过 `MIUSK_MUSIC_DIR` 指定已有目录）并放入音乐，再在「曲库」页发起扫描；目录不存在时扫描会提示曲库根目录不可访问。启动时会创建默认曲库，扫描需手动触发。若仅供自己使用，可设置 `MIUSK_AUTH_ALLOW_REGISTRATION=false` 关闭后续注册。

## Docker 部署与本地构建

根目录 `docker-compose.yml` 保留本地构建流程，会分别用 `Dockerfile` 和 `Dockerfile.web` 构建后端与 Web 生产镜像。后端 JSON/OpenSubsonic/SSE/Range 与 Web 的 SSR、Server Functions、Cookie、流式代理在两个独立容器中运行，均以非 root 用户 `miusk` 启动。音乐目录固定只读挂载，SQLite、封面原件、插件和缓存落在持久化目录。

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

本地 Compose 同样默认只绑定 `127.0.0.1`（Web `${MIUSK_WEB_PORT:-3000}`、后端 `${MIUSK_PORT:-8080}`），且 `.env.example` 默认 `MIUSK_AUTH_ALLOW_REGISTRATION=false`。需要局域网访问时明确设置 `MIUSK_WEB_BIND=0.0.0.0` / `MIUSK_BACKEND_BIND=0.0.0.0`，并先在仅本机可访问时完成管理员注册。Web 的浏览器请求只访问 Web 容器，再由 Web 的 `MIUSK_API_URL=http://miusk:8080` 在容器网络内访问后端；跨主机部署需把它改成 Web 容器可访问的后端地址。

### 发布镜像与 GHCR

发布使用两个独立生产镜像，均发布 `linux/amd64` 与 `linux/arm64`：

- `ghcr.io/iyoumy/miusk`：Ktor 后端（Fat JAR + FFmpeg）
- `ghcr.io/iyoumy/miusk-web`：TanStack Start SSR 生产服务（`node apps/web/server.mjs`，不是 `vite preview`）

发布标签使用固定版本（例如 `0.1.0-alpha.1`）和预发布滚动标签 `alpha`，**不会**更新或覆盖 `latest`。这些标签仍可能随着同一版本重新发布而指向新的镜像；需要严格固定镜像时请记录并使用实际镜像 digest。GHCR 包默认可能是私有的：安装前在 GitHub 对应 package 的 Settings 中把可见性改为 Public，或先登录有 `read:packages` 权限的令牌：

```bash
export GHCR_USER=your-github-username
export GHCR_TOKEN=your-token
echo "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
```

## 发布流程

在 GitHub 创建并发布预发布（例如 `gh release create v0.1.0-alpha.1 --prerelease --title ... --notes ...`）后，[release 工作流](../.github/workflows/release.yml)自动执行：

1. 用支持 SHA-256 Git 仓库的 `actions/checkout@v7.0.1` 检出主仓与公开子模块，运行后端子模块锁校验、测试、Fat JAR 构建、Web 构建、类型校验和 Web 浏览器测试；
2. 从检出的提交读取 OCI revision，构建并推送两个固定版本多架构镜像；
3. 在 AMD64 runner 上按 digest 拉取两个镜像，验证初始化、认证、Cookie 轮换、客户端 IP、扫描、Range 和 SSE；
4. 发布任务按队列串行执行。冒烟测试通过后，数字编号的 Alpha 版本才更新两个 `alpha` 标签，旧版本重跑会跳过更新。手动重发要求目标标签包含检查脚本，Alpha.1 这类缺少脚本的历史标签会在推送前停止。两个包分步更新，推送失败时尝试恢复原 digest。需要严格配对时使用固定版本；
5. 上传 `docker-compose.yml`、`env.example` 和 `backup.sh` 到同一个 Release，重复执行使用 `--clobber`。

工作流顶层只有 `contents: read`，镜像任务额外仅授予 `packages: write`，附件任务仅授予 `contents: write`，不持久化 checkout 凭据。`verify.yml` 同样使用 `actions/checkout@v7.0.1`；两仓公开，子模块通过 HTTPS 访问。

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
| `/openapi` | `GET` | OpenAPI 3.1 JSON 规范文档（默认开启） |
| `/swagger` | `GET` | 交互式 Swagger UI（默认开启） |

## 原生 API：账号、设备与会话

客户端以 `/api/v1` 为前缀，使用 `/openapi` 或 `@miusk/shared` 的类型。受保护请求携带 `Authorization: Bearer <accessToken>`。`/rest` 使用独立的 OpenSubsonic 应用密码或 API Key。遇到原生 API 错误时按 `code` 处理，`message` 用于说明，排查问题时保留 `requestId`。

- `POST /auth/register` 和 `POST /auth/login` 可在 JSON 中传 `deviceId`，例如 `"3779d531-85af-4346-b0fd-e10d332c6809"`。客户端为每个安装实例随机生成一次 UUID，后续登录复用。格式错误返回 400。旧客户端可省略，服务端保留未知状态，不根据 IP 或 User-Agent 合并设备。
- `GET /auth/sessions` 只列出当前账号的有效会话。按 `(userId, deviceId)` 区分设备，同一设备可以有多个会话。`id` 标识单次会话，`isCurrent` 标识本次请求使用的会话。刷新令牌保留会话；改密会替换会话并保留当前设备。设备 ID 由客户端提供，不参与鉴权和吊销判断。
- Web 服务端用独立的 HttpOnly Cookie `miusk_device_id` 保存浏览器标识，有效期一年。登出保留标识；清除 Cookie 或标识过期后再次登录会生成新值。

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
- `GET /api/v1/plays/history?after=0&limit=100` 返回 `PlayHistoryPage`（上限 200）。按账号内写入序号升序返回；处理完每页后保存 `nextAfter`，`hasMore` 为真时继续拉取。迟到事件排在新游标之后，日期仍按播放时间计算。曲目清理后保留事件。
- 兼容入口 `/api/v1/scrobble` 与 `/rest/scrobble` 共用历史写入。提供时间时按账号、曲目、毫秒时间去重；缺少时间时保留未知，无法可靠区分重试和新播放。`submission=false` 不计次。没有已知播放时间的曲目和专辑不进入最近播放，但计入常听，常听列表的 `lastPlayedAt` 此时为空。旧历史保留原时间，无法确认的设备、来源、日期和时长为空。

## 配置项

主要环境变量（默认值见 `src/main/resources/application.yaml` 与 `.env.example`）：

- `PORT` / `MIUSK_HOST`：后端监听端口与地址。Compose 用 `MIUSK_PORT` 设置宿主机映射端口
- `MIUSK_MUSIC_DIR`、`MIUSK_DATA_DIR`、`MIUSK_PLUGINS_DIR`、`MIUSK_CACHE_DIR`：数据目录
- `MIUSK_CORS_ALLOWED_HOSTS`、`MIUSK_CORS_ALLOW_CREDENTIALS`：CORS 规则
- `MIUSK_OPENAPI_ENABLED`：是否暴露 `/openapi` 与 `/swagger`
- `MIUSK_AUTH_ALLOW_REGISTRATION`：初始化后是否继续开放注册；发布 Compose 默认 `false`
- `MIUSK_SCAN_CONCURRENCY`、`MIUSK_SCAN_BATCH_SIZE`、`MIUSK_SCAN_MISSING_GRACE_HOURS`：扫描并发数、入库批量和缺失文件清理宽限期
- `LOG_LEVEL`：Logback 日志级别
- `MIUSK_VERSION`：发布镜像标签与 Compose 默认固定版本，以发布附件为准
- `MIUSK_WEB_BIND`、`MIUSK_WEB_PORT`：Web 宿主机绑定地址与端口（默认 `127.0.0.1:3000`）
- `MIUSK_BACKEND_BIND`、`MIUSK_PORT`：发布 Compose 后端宿主机绑定地址与端口（默认 `127.0.0.1:8080`）
- `MIUSK_API_URL`：Web 服务端访问后端的地址；Compose 内为 `http://miusk:8080`
- `MIUSK_COOKIE_SECURE`：Web Cookie 的 `Secure` 属性，`auto` 按请求协议或 `X-Forwarded-Proto` 判定

## 原生与 OpenSubsonic 音频播放

`GET` 或 `HEAD /api/v1/tracks/{id}/stream`、`/rest/stream` 和 `/rest/stream.view` 默认发送原文件，支持 HTTP Range。客户端确认无法解码或用户主动选择后，再传入转码参数。Web 同源代理 `/api/tracks/{id}/stream` 转发相同参数与音频响应头。类型见 `AudioStreamQuery` 和 `AudioDeliveryHeaders`。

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
