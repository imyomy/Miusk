# Miusk

基于 Kotlin 与 **Ktor 3** 的插件化自托管音乐流媒体后端系统，兼容 **OpenSubsonic** 协议（XML/JSON 双格式）。

[Web 后台](apps/web/README.md) 支持扫描本地音乐、浏览专辑和艺术家、管理收藏与歌单，以及播放音乐和查看[同步歌词](packages/lyrics/README.md)。编辑默认保存到曲库。需要修改音频文件时，可单独调用 [miusk-tagger](miusk-tagger/README.zh-CN.md) 写回。

## 搜索曲目和歌词

按 `Ctrl + K` 或 `⌘ + K` 打开命令面板。SQLite 曲库默认检索歌名、艺术家、专辑、流派、年份、分组、唱片副标题、自定义字段和当前主歌词。歌词可跨行匹配，忽略标点、空格和时间标签。单字搜歌词时请加上 `歌词:`。

输入 `:` 选择字段，用空格组合条件。流派和格式会提示库中已有的值。示例：

- `艺术家:周杰伦 歌词:下雨` 只找这位艺术家的歌词。
- `lyrics:"hello world"` 按完整短语匹配。
- `genre:Jazz year:2000-2009 format:flac` 同时限制流派、年份和格式。
- `MOOD:Calm bpm:90-120` 组合自定义标签和速度范围。

点击曲目或按 Enter 打开标签预览侧边栏，点击其中的「播放」开始播放。同步歌词命中时，按 Shift + Enter 或点时间戳从命中行前 3 秒播放。升级后首次启动会从现有曲库重建搜索索引，无需重新扫描音频。

## 专辑和艺术家资料

在专辑页的「编辑资料」中修改名称、排序名称和发行日期（年、年月或完整日期）。艺术家页可编辑姓名、别名和简介，多个别名每行填写一个。展开关联曲目可以核对数量与前 50 首曲目。保存时会重新检查版本、资料和关联曲目，预览失效时需重新加载。

- 资料保存在原实体上。手动修改自动锁定，可逐项恢复并解锁。专辑归组、曲目标签和文件不随资料改名。批量修改曲目标签请在「曲目」页点击「多选」→「编辑标签」。当前不提供实体合并或拆分。
- 自动归组采用规范化的专辑名、专辑艺术家和文件发行年份。缺少专辑艺术家时，合辑使用 Various Artists，其他专辑使用首位曲目艺术家。不同年份的同名再版分开，缺少年份的曲目单独归组。目录、碟号和 MusicBrainz ID 不参与归组。
- 新艺术家按规范化署名识别，保留已有的同名艺术家关联，别名只用于检索。MusicBrainz 标识仅供参考，曲目间发行 ID 冲突时专辑不展示冲突的 ID。
- 旧曲库升级后需全量扫描一次。已手动指定专辑归属或分别编辑了资料的专辑可能继续独立显示。扫描不会写入音频文件。

### 文件标签与自定义字段

| 来源 | 多值规则 | 重扫与写回 |
| --- | --- | --- |
| 标准音频标签 | 单值按解析器的字段规则读取，艺术家和流派保留列表 | 重扫刷新文件快照，锁定字段继续显示曲库值。只有确认写回才修改文件 |
| 曲库 `custom.*` | 名称保留大小写。值是有序字符串数组，保留重复项，每项去除首尾空白，最多 128 项，每项最多 4096 字符 | 扫描不覆盖手动值，恢复到无文件值时删除该字段。永不加入写回请求 |
| M4A `mdta` 等文件扩展标签 | 暂未自动导入。接入时以文件键与命名空间标明来源，重复键按文件顺序保留多值，不按逗号拆分 | 仅刷新文件来源的快照，同名手动值优先。读取失败或截断不视为删除，完整读取确认缺失后才清理文件值 |

## 跨页选择与批量编辑

在「曲目」页先筛选，再点击「多选」。表头复选框只选择当前页，翻页保留选择。结果超过一页时，可点击「全选曲库」或「全选筛选结果」，再取消勾选要排除的曲目。更改筛选或排序会清空选择。

| 操作 | 处理范围 | 保存方式 |
| --- | --- | --- |
| 编辑标签 | 一次最多 500 首，超出时先缩小选择范围 | 一次提交本批修改。遇到版本冲突，整批不保存，重新加载后再核对 |
| 在线匹配 | 跨页全选后每批处理 50 首 | 先核对并保存本批，再点「匹配下一批」。逐首保存，部分失败时已成功的修改保留 |

两种操作都只更新曲库。全选时浏览器只记录筛选条件和排除项。打开标签编辑器或开始匹配时，服务端才确定曲目范围。遇到数量变化提示，请刷新列表后重新选择。详见[批量匹配与重试](docs/metadata-plugins.md#批量匹配)。

## 在线匹配

Miusk 不预装音乐源。在「曲库 → 曲库目录 → 在线元数据 → 从仓库安装插件」粘贴独立仓库 `miusk-plugins` 的 `catalog.json` 链接，选装 QQ 音乐或网易云音乐，也可以同时安装。新来源自动启用，默认不预选。仅打开曲目详情不会联网搜索；打开「在线匹配」后，会立即用当前曲名和艺术家向所有已启用的来源查询，默认来源只影响结果排序，不会限制其他已启用来源。修改搜索框关键词只会改变查询词，不能限制来源；需要缩小查询范围时，请先在「曲库目录 → 在线元数据」停用不需要的来源。

打开曲目详情，在「基础标签」旁点「在线匹配」。核对各平台候选的专辑和时长，分别选定版本，再逐项选择标签、封面与主歌词。预览后保存到曲库，修改的标签自动锁定。需要修改原文件时再执行写回。来源错误或内容缺失时可保留当前值。详见[插件接口与测试](docs/metadata-plugins.md)。

## 封面、歌词与文件写回

点击曲目行打开详情，点击封面或音轨号播放。「⋯」菜单用于安排播放队列和管理歌单。

具有元数据编辑权限的用户可以在详情侧栏点击封面管理图片，在「基础标签」「歌词」和「文件与元数据」各区编辑内容或写回文件。

- **管理封面**支持上传或替换 8 MB 以内的 JPG、PNG，也可以移除封面。打开「应用到整张专辑」可统一使用当前封面、新图片或移除整张专辑的封面。曲库会锁定修改过的封面。
- **编辑歌词**支持直接输入或导入 1 MB 以内的 UTF-8 LRC。时间偏移按毫秒叠加，正数提前、负数延后，可预览前三行的时间变化。如有外部或内嵌歌词，「恢复原歌词」会预览并重新启用当前扫描版本，手动歌词留作备选。该功能不回滚已确认的文件写回。
- **写回文件**仅处理当前曲目的待写标签，支持标准 FLAC、MP3（无标签或常规 ID3v2.3/2.4）和 RIFF WAV。自定义字段留在曲库。封面和歌词默认不写入，打开相应开关会替换整组内嵌图片或歌词，包括其他版本。外部文件不变。

写回预览会提示受保护的 ID3 备注和日期精度限制。修改备注时，如果文件有多条备注或备注带描述，服务会拒绝覆盖。ID3v2.3 仅支持写入年份或完整日期。只知道年月时可保留在曲库，服务不会自动补日。

写回要求本地曲库已启用且可写，服务进程能在音频目录创建和替换文件。Compose 默认只读。如需启用，在部署配置中将音乐目录挂载的 `:/music:ro` 改为 `:/music:rw` 并重建容器。扫描期间和文件变动后会拒绝写回，外部修改后请先重新扫描。

每次写回都会在原目录保留完整的隐藏备份 `.miusk-*.bak`，文件名见成功提示和审计记录。请预留备份和临时文件所需空间，备份不会自动清理。服务先回读校验再原子替换，后续数据库事务失败时尝试恢复原文件。如果检测到替换后的文件又被修改，会保留备份并停止自动恢复。需手动恢复时，先暂停写入并另存当前文件，核对备份后将备份复制回原文件名，再完整扫描。已锁定字段仍以曲库为准，可在「编辑标签」中恢复文件值。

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

## 准备源码

在仓库根目录运行 `git submodule update --init --recursive`。本地构建和 Docker 构建都需要 `miusk-tagger`，当前 [.gitmodules](.gitmodules) 使用 GitHub SSH 地址。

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

## Docker 部署

当前 Compose 只启动后端。Web 服务需单独运行，跨主机时将 Web 服务的 `MIUSK_API_URL` 设为它能访问的后端地址。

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
IMAGE="$(docker compose config --images | head -n 1)"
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

容器以非 root 用户 `miusk` 运行，其 UID/GID 由构建环境分配，不应写死。常规 Linux Docker（使用 bind mount、非 rootless）场景下，`/data` 挂载目录不可写会导致 SQLite 报错 `SQLITE_CANTOPEN: Unable to open the database file` 并反复退出；`/plugins` 和 `/cache` 也需可写。已有目录请先核对内容和权限，不要递归修改。

4. 启动服务：

```bash
docker compose up -d
```

## 备份与恢复

需要停服备份实际使用的数据库、数据目录、封面原件和必要配置。默认目录如下：

- `/data`（`MIUSK_DATA_DIR`）：`miusk.db` 及同目录的 WAL/SHM 文件、`.jwt-secret`、`.subsonic-key` 等运行配置，以及 `artworks/` 中不可重建的封面原件。封面原件现保存在数据目录；旧版本放在 `/cache/artworks` 的图片会在启动时校验后复制迁移到 `/data/artworks`，旧缓存文件不会被删除，迁移失败会在下次启动重试。升级后在确认旧缓存中的图片已完整迁移并核对之前，仍须把 `/cache/artworks` 纳入备份。
- `/plugins`（`MIUSK_PLUGINS_DIR`）：本地插件目录。从仓库安装的插件设置和代码保存在数据库中；通过该目录提供的本地插件文件按需一并备份。
- 音乐目录与 `.lrc`、侧车封面等旁车文件请单独保存；音频原目录中的 `.miusk-*.bak` 只用于单文件写回恢复，不能替代完整备份。
- `/cache`（`MIUSK_CACHE_DIR`）仅用于可重建的临时缓存和缩略图，不能替代 `/data/artworks` 中的封面原件。配置和环境变量（`.env` 等）也需一并保存。
- `.jwt-secret`、`.subsonic-key` 等隐藏文件默认权限为 `600`，属于容器镜像内的运行用户 `miusk` 而不是宿主机当前用户；使用普通宿主机用户备份时请通过 `sudo` 或可读取这些文件的账号复制，并保留隐藏文件。

恢复后建议核对曲目身份、字段锁、手动歌词、封面原件、收藏、歌单顺序、播放历史和登录配置是否完整。

## 配置项

主要环境变量（默认值见 `src/main/resources/application.yaml` 与 `.env.example`）：

- `PORT` / `MIUSK_HOST`：后端监听端口与地址。Compose 用 `MIUSK_PORT` 设置宿主机映射端口
- `MIUSK_MUSIC_DIR`、`MIUSK_DATA_DIR`、`MIUSK_PLUGINS_DIR`、`MIUSK_CACHE_DIR`：数据目录
- `MIUSK_CORS_ALLOWED_HOSTS`、`MIUSK_CORS_ALLOW_CREDENTIALS`：CORS 规则
- `MIUSK_OPENAPI_ENABLED`：是否暴露 `/openapi` 与 `/swagger`
- `MIUSK_SCAN_CONCURRENCY`、`MIUSK_SCAN_BATCH_SIZE`、`MIUSK_SCAN_MISSING_GRACE_HOURS`：扫描并发数、入库批量和缺失文件清理宽限期
- `LOG_LEVEL`：Logback 日志级别

## OpenSubsonic 音频播放

`/rest/stream` 默认发送原文件，支持 HTTP Range。客户端可通过以下参数请求实时转码，参数也适用于 `/rest/stream.view`。

| 参数 | 行为 |
| --- | --- |
| `format=raw` | 始终直出，忽略码率和转码偏移 |
| `format=mp3` 或 `format=opus` | 输出 MP3 或 Ogg Opus。源格式和码率已符合要求且没有偏移时，直接发送原文件 |
| `maxBitRate` | 单位为 kbps，0 表示不限制。仅要求限速时，超出上限或码率未知才转码，优先选 MP3 |
| `timeOffset` | 从指定的整数秒开始转码。支持时服务器声明 `transcodeOffset` v1 |

转码默认使用 192 kbps，目标范围为 8–320 kbps，MP3 取不超过上限的可用档位。转码流按需生成，使用 `timeOffset` 跳转，不提供字节范围或预估长度。下载原文件可使用 `/rest/download` 或 `/rest/download.view`。

Docker 镜像包含 FFmpeg。本地运行可用 `MIUSK_FFMPEG_PATH` 指定可执行文件，默认从 PATH 查找 `ffmpeg`。启动时检测 `libmp3lame` 和 `libopus`。通过 `MIUSK_TRANSCODE_CONCURRENCY` 控制同时转码数，默认 2，设为 0 可关闭。编码器不可用或名额已满时，需转码的请求返回 Subsonic 错误，原文件播放和下载仍可用。
