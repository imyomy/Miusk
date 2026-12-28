# Miusk 在线元数据插件设计 · v1

Miusk 不预装音乐源。首期 QQ 音乐和网易云音乐由独立仓库 `miusk-plugins` 提供，支持单曲和批量在线匹配。

**插件只负责从一个平台取回候选和内容。** Miusk 负责展示版本差异、组合字段、检查权限和保存。第三个源应当只需增加一个插件包，宿主、数据库和 Web 不增加平台分支。

## 从仓库安装

1. 在「曲库 → 曲库目录 → 在线元数据」打开「从仓库安装插件」，粘贴发布者提供的 `catalog.json` 直链，点击「读取仓库」。
2. 核对插件名称和版本，选中一个或多个插件并安装。新插件自动启用，不指定默认来源。再次安装同一 ID 会替换代码，包括换回旧版本，并保留启停状态与默认选择。
3. 插件脚本和清单保存在曲库数据库中。重启不访问仓库，不自动更新。目录更新后需重新粘贴链接。旧版随包的音乐源需要重新安装。

本地验证可将独立仓库的 `catalog.json` 复制到服务器 `MIUSK_PLUGINS_DIR`（默认 `./volumes/plugins`），使用 `local://miusk-plugins` 读取。只允许受信任的管理员写入该目录。这里也接受自行构建的未签名目录，客户端无法指定其他文件路径。

### 目录格式与信任范围

[目录读取器](../src/main/kotlin/com/youmy/library/scraping/PluginCatalog.kt) 接受 GitHub Pages 和 `raw.githubusercontent.com` 上的 HTTPS 直链，文件名必须为 `catalog.json`，不跟随重定向。最大 2 MiB，最多 32 个插件。外层 JSON 的 `payload` 是 UTF-8 JSON 字符串，包含 `version: 1` 和 `plugins` 数组。每项含 `manifest` 和 `source`。远程目录必须提供对原始 payload 字符串的 Ed25519 签名（Base64），使用[发布公钥](../src/main/resources/plugin-publisher.pub)验证。只向客户端返回清单和十分钟有效的目录 ID，安装复用该管理员预览过的内容。

## 单曲匹配

1. 在[曲目详情](../apps/web/src/features/music/track-detail-drawer.tsx)的「基础标签」旁打开「在线匹配」，自动用曲名和艺术家搜索已启用的来源。打开详情、扫描曲库和播放均不会触发搜索。
2. 查看聚合的候选列表。曲名一致、时长接近的版本优先，同等条件下按各源的结果顺序交错展示，默认源优先。可切换来源、修改关键词重新搜索或翻页。封面缩略图通过宿主读取。
3. 点击候选后查看与曲库不同的字段。默认勾选该版本中未锁定的文本与数字标签。封面、歌词及锁定字段需主动选择。全选跳过锁定字段，取消全选和「仅歌词」同时作用于数据和歌词。
4. 需要混合来源时点击「添加来源」，为每个字段选择取值。每个来源只使用一个版本。更换某一来源的版本会保留其他来源的手选值和已取消勾选的字段。
5. 预览实际变更，包括排序曲名、年份等联动结果。确认后保存到曲库，变更的标签会锁定。写回音频文件仍是单独的操作。

## 批量匹配

在曲目列表点击「多选」，表头复选框选择当前页，翻页保留选择。「全选曲库」会跨页选择所有曲目，设置筛选条件后可「全选筛选结果」。普通标签编辑一次限 500 首。点击「在线匹配」，选择元数据、歌词或封面。三个入口只请求相应内容。

- 元数据每个字段可选「跳过」「仅补空」「覆盖」。歌词和封面可选「仅补空」或「覆盖」。默认仅补空，可一键全部跳过、全部补空或全部覆盖。已锁定标签始终跳过。缺失值不会清空原内容。仅补空时也不会用不同年份的发行日期覆盖已有年份。
- 按优先级尝试来源时，默认来源排在首位，默认最多尝试四个来源。也可只勾选指定来源。默认同时匹配两首，可选一首或四首。
- [匹配服务](../src/main/kotlin/com/youmy/library/scraping/BatchMatcher.kt)检查每个来源的前十个候选，要求规范化曲名一致且艺术家有交集。双方时长已知时，允许相差四秒。多个候选仅在专辑唯一命中时采用。按文件名搜索时使用去掉扩展名和曲序前缀的文件名，匹配曲名与艺术家的组合，只有曲名时还需时长佐证。
- 无匹配、多个版本或来源缺少所需内容时可继续尝试后续来源。结果每页展示 50 首，每条结果都能打开「单曲匹配」。手动保存后该曲目会移出待保存项。可逐首展开检查变更，再跨页统一确认勾选项。
- 队列在当前页面运行。停止后已发出的请求会完成，可继续匹配剩余曲目或重新匹配失败项。保存按曲目分别提交，失败不会回滚已经成功保存的歌曲。关闭页面不会继续派发请求。

## 统一契约与运行时

- 在独立仓库内，每个源有与 ID 同名的目录，包含 `manifest.json` 和 `index.ts`。清单声明名称、版本、能力及允许访问的 HTTPS 主机。
- 插件通过独立仓库中 `sdk.ts` 的 `register` 注册同步方法。`search` 接收关键词和从 1 开始的页码，每次最多返回 10 条。`resolve` 按已选歌曲补标签与封面地址。`lyrics` 按同一版本获取主歌词，缺失返回 null。时长单位为毫秒，平台 ID 使用字符串，艺术家和流派使用数组。
- [Kotlin Provider](../src/main/kotlin/com/youmy/library/scraping/Provider.kt) 定义了 JS 和原生实现共用的接口。平台适配器负责单位和字段映射，宿主用白名单及现有标签校验器清理无效值。详情只用有效字段覆盖搜索摘要。插件不能指定本地实体、锁、写回或清空操作。
- 插件仓库通过 Bun 将各源打成单文件 IIFE。宿主构建和运行均无需 Bun、Node 或 JNI。
- [RhinoProvider](../src/main/kotlin/com/youmy/library/scraping/RhinoProvider.kt) 使用 Rhino 1.9.3 解释模式，每个源延迟编译并复用 Script，每次调用新建 Context 与安全标准作用域，关闭 Java 类访问。字符串桥接只提供 HTTP 文本与 Base64 文本解码。请在 Rhino 中验证实际构建产物，尤其是循环内的常量声明，不能仅依赖 Bun 运行结果。
- [HTTP 宿主](../src/main/kotlin/com/youmy/library/scraping/ProviderHttp.kt) 使用 OkHttp，禁用重定向和代理，限制 HTTPS 主机和端口，在连接时过滤回环、私网和链路本地地址。每个源最多并发两次调用，每次最多三次请求、约 8 秒。HTTP 429 后该源冷却 30 秒。文本响应最多 2 MiB，封面最多 8 MiB，主歌词最多 1 MiB。
- 仅安装可信代码。Rhino 与宿主共用 JVM，不提供进程级资源隔离。首期不接入账号登录、自动全库刮削、逐字歌词转换或平台长期绑定。

## 宿主接口和保存

见 [Ktor 路由](../src/main/kotlin/com/youmy/library/scraping/ScrapingRoutes.kt) 和 [共享类型](../packages/shared/src/library.ts)。下表省略 `/api/v1`。设置要求 `PLUGINS_MANAGE`，其他操作要求 `METADATA_EDIT`。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /metadata/providers` | 获取已启用的来源和默认值 |
| `GET/PUT /libraries/settings/metadata-providers` | 管理全局来源设置，更新时清空临时结果 |
| `POST /libraries/settings/metadata-providers/catalog` | 输入 url，返回 catalogId 与插件清单，要求 PLUGINS_MANAGE |
| `POST /libraries/settings/metadata-providers/install` | 输入 catalogId 与 ids，按所选 ID 安装，要求 PLUGINS_MANAGE |
| `POST /tracks/{id}/scrape/search` | 输入 providerId、keyword、page、revision，按源返回候选摘要和 candidateId |
| `POST /tracks/{id}/scrape/resolve` | 输入 candidateId 和 revision，并行查详情、歌词，校验封面，返回 resultId、内容及失败项 |
| `GET /tracks/{id}/scrape/covers/{key}?revision=…` | 使用 candidateId 获取缩略图、resultId 获取单曲封面或批量 previewId 获取预览封面 |
| `POST /tracks/{id}/scrape/preview` | 输入 revision 和 choices，键为字段名，值为 resultId。省略项沿用本地编辑规则。返回差异与 previewId |
| `POST /tracks/{id}/scrape/batch-preview` | 输入 providerId、filename、fields，每个字段为 FILL 或 OVERWRITE，省略表示跳过。返回单首状态、版本、差异与可用的 previewId |
| `POST /tracks/{id}/scrape/apply` | 输入 previewId 和 revision，确认后返回 TrackMetadata |

[临时缓存](../src/main/kotlin/com/youmy/library/scraping/ScrapeCache.kt) 将候选、结果及预览绑定至用户、曲目和版本。有效期 10 分钟，最多 512 项，按估算数据量限制为 32 MiB。批量预览单独缓存 30 分钟，最多 8192 项、32 MiB。封面原图被淘汰后重新下载并核对摘要。批量保存时遇到过期预览，会用原来源和规则重新请求一次，只有曲目版本、候选、变更内容以及歌词或封面摘要一致才会继续保存。平台 ID 与 URL 仅在后端短期使用，前端只能提交本次结果的标识。

[保存服务](../src/main/kotlin/com/youmy/library/scraping/ScrapingService.kt) 在写事务外完成网络请求和图像校验，确认时复用现有内容寻址封面存储。曲目变更、主歌词、关系、索引和审计在一次写事务中提交，重新检查预览及版本，成功只增加一次 revision。失败时已落盘且未被引用的封面可能留在缓存中。手动确认按 MANUAL 处理，自动刮削策略仍独立生效。

## 验证

在仓库根目录执行，联网测试会向两个平台发送固定曲名与歌手，检查搜索、详情、主歌词及封面解码。

```sh
sh gradlew test buildFatJar
MIUSK_TEST_CATALOG="$PWD/../miusk-plugins/catalog.json" sh gradlew :test --tests '*ProviderSmokeTest' --rerun-tasks
```

[插件测试](../src/test/kotlin/com/youmy/ProviderSmokeTest.kt) 默认使用带签名的测试插件。[曲库测试](../src/test/kotlin/com/youmy/ScrapingTest.kt) 覆盖来源权限、过期与容量限制、双源混选、重复提交、全量重扫、来源停用和索引故障回滚。
