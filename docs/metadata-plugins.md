# Miusk 在线元数据插件设计 · v1

首期内置 QQ 音乐和网易云音乐，支持单曲手动刮削。

**插件只负责从一个平台取回候选和内容。** Miusk 负责展示版本差异、组合字段、检查权限和保存。第三个源应当只需增加一个插件包，宿主、数据库和 Web 不增加平台分支。

## 一次手动刮削

1. 管理员在「曲库」的「在线元数据」中启停源、指定一个全局默认源。沿用分段列表与单选控件。初次未指定时保留本地值。停用默认源时同时清空默认项。
2. 在[曲目详情](../apps/web/src/features/music/track-detail-drawer.tsx)的「基础标签」旁打开「在线匹配」。预填标题和艺术家，允许修改查询。用户点击搜索后并行查询所选源，初始勾选已启用的源，可单独取消。打开详情、扫描曲库和播放均不联网。
3. 每个源独立展示候选，默认源排在前面。展示标题、版本、艺术家、专辑和时长，与本地时长并排。每源最多选一个版本，可只用一个源。选中后才补详情，不自动认定首条命中。某源失败时保留其他结果并提供单独重试。
4. 对照表每行是一个字段，每列是「当前值」或一个已选版本。点击值完成单选。窄屏按字段纵向列出选项。封面显示缩略图，歌词可滚动对照。预览时显示实际变更项数。
5. 保存前展示排序名、年份等连带变化及可能的专辑归属变化。一次确认只更新当前歌曲的曲库数据。写回音频仍走已有的独立操作。

例如用户已选定两边的歌曲版本，全局默认源为 QQ 音乐。以下为示意数据。

| 字段 | 当前值 | QQ 音乐 | 网易云音乐 | 最终选择 |
| --- | --- | --- | --- | --- |
| 标题 | 海阔天空（已锁定） | 海阔天空 | 海阔天空 | 当前值 |
| 专辑 | 空 | 乐与怒 | 海阔天空 | QQ 音乐 |
| 封面 | 已有图片 | 图片 A | 图片 B | 网易云音乐 |
| 歌词 | 空 | 逐行歌词 A | 逐行歌词 B | QQ 音乐 |

- 全局默认仅影响预选。用户确认该源的版本后，预选其有效且与当前值不同的未锁定标签。缺失值、已锁定字段、封面和歌词初始保留本地值。允许用户明确点选替换已锁定字段，保存后保持锁定。其他源不自动补位。
- 手选优先于预选。切换某源版本时移除依赖旧候选的选择，保留另一源及手选的本地值。晚到的请求不能覆盖新版本或用户选择。重新搜索重置候选和选择。
- 预览使用与保存相同的字段计算逻辑。排序名、年份沿用编辑器的联动与锁定规则。缺失、失败和空字符串均不表示清空。

## 统一契约与运行时

- 在 [packages/metadata-plugins](../packages/metadata-plugins) 下添加与源 ID 同名的目录，包含 `manifest.json` 和 `index.ts`。清单字段参考 [QQ 音乐](../packages/metadata-plugins/qq/manifest.json)。宿主从随包清单读取 ID、名称、版本、能力及允许访问的 HTTPS 主机。每个源单独声明网络范围。
- 插件通过 [SDK](../packages/metadata-plugins/sdk.ts) 的 `register` 注册同步方法。`search` 接收关键词和从 1 开始的页码，每次最多返回 10 条。`resolve` 按已选歌曲补标签与封面地址。`lyrics` 按同一版本获取主歌词，缺失返回 null。时长单位为毫秒，平台 ID 使用字符串，艺术家和流派使用数组。
- [Kotlin Provider](../src/main/kotlin/com/youmy/library/scraping/Provider.kt) 定义了 JS 和原生实现共用的接口。平台适配器负责单位和字段映射，宿主用白名单及现有标签校验器清理无效值。详情只用有效字段覆盖搜索摘要。插件不能指定本地实体、锁、写回或清空操作。
- Gradle 的 `buildMetadataPlugins` 任务通过 Bun 将各源打成单文件 IIFE。脚本和清单索引随 Fat JAR 分发。运行时无 Bun、Node 或 JNI 依赖。只加载内置可信脚本，未开放可写目录的脚本安装。
- [RhinoProvider](../src/main/kotlin/com/youmy/library/scraping/RhinoProvider.kt) 使用 Rhino 1.9.3 解释模式，每个源延迟编译并复用 Script，每次调用新建 Context 与安全标准作用域，关闭 Java 类访问。字符串桥接只提供 HTTP 文本与 Base64 文本解码。请在 Rhino 中验证实际构建产物，尤其是循环内的常量声明，不能仅依赖 Bun 运行结果。
- [HTTP 宿主](../src/main/kotlin/com/youmy/library/scraping/ProviderHttp.kt) 使用 OkHttp，禁用重定向和代理，限制 HTTPS 主机和端口，在连接时过滤回环、私网和链路本地地址。每个源最多并发两次调用，每次最多三次请求、约 8 秒。HTTP 429 后该源冷却 30 秒。文本响应最多 2 MiB，封面最多 8 MiB，主歌词最多 1 MiB。
- 这套执行限制只用于项目内置代码。第三方脚本需要另行评估隔离和授权。首期不接入账号登录、自动全库刮削、逐字歌词转换或平台长期绑定。

## 两个平台如何接入

本节依据本地克隆的 [Lyrico-Plugins 4a5c511](https://github.com/Replica0110/Lyrico-Plugins/tree/4a5c51182451553c88da9908d8510f9e8394114b) 核对外部调用与响应结构。以下路径只存在于各自插件中，均需持续验证。首期独立实现，不分发参考仓库的代码、图标或插件包。

| 步骤 | QQ 音乐 | 网易云音乐 |
| --- | --- | --- |
| 搜索 | GET `shc.y.qq.com/soso/fcgi-bin/client_search_cp`，传 `w/p/n/new_json=1`，读取 `data.song.list`。展开 `grp` 中的其他版本，按歌曲 ID 去重 | POST `music.163.com/api/cloudsearch/pc`，表单传 `s/type=1/offset/limit`，读取 `result.songs`。偏移为 `(page - 1) * pageSize` |
| 临时标识 | `id` 为歌曲数字 ID 字符串，`ref` 携带歌曲 MID 和专辑 MID | `id` 为歌曲 ID 字符串，`ref` 携带专辑 ID |
| 标签 | `singer[].name`、`album.name`、`time_public`、`index_album`。非负 `index_cd` 加一，`interval` 秒转毫秒 | 兼容 `ar/artists`、`al/album`、`dt/duration` 毫秒、`no` 和 `cd`。将 “01” 转成 1，无法确定的编号省略。发行时间按平台日期语义转换 |
| 补详情 | 通过 `u.y.qq.com/cgi-bin/musicu.fcg` 合并请求 `get_song_detail_yqq` 和 `GetAlbumDetail`，补流派和专辑艺术家 | 通过 `/api/v3/song/detail` 按 ID 补缺，必要时用 `/api/v1/album/{id}` 查专辑艺术家。响应 ID 必须吻合 |
| 封面 | 根据专辑 MID 生成 `y.gtimg.cn` 图片地址，缺失时尝试单曲图 | 取专辑 `picUrl`，校验具体 CDN 主机，不能取图时保留标签 |
| 歌词 | 按歌曲数字 ID 调用 `GetPlayLyricInfo`，支持普通 Base64 文本 LRC | 按歌曲 ID 请求 `/api/song/lyric/v1`，读取 `lrc.lyric` |
| 降级 | 缺 MID 时跳过对应详情，保留已有歌曲信息 | 无专辑、无日期仍能预览有效歌词。无 LRC 时单独标记该项不可用 |

参考位置为 [QQ 搜索及字段](https://github.com/Replica0110/Lyrico-Plugins/blob/4a5c51182451553c88da9908d8510f9e8394114b/qq/source.js#L34-L110)、[QQ 详情](https://github.com/Replica0110/Lyrico-Plugins/blob/4a5c51182451553c88da9908d8510f9e8394114b/qq/lib/02_metadata.js#L104-L155)、[网易云搜索](https://github.com/Replica0110/Lyrico-Plugins/blob/4a5c51182451553c88da9908d8510f9e8394114b/netease/source.js#L486-L539)和[网易云详情](https://github.com/Replica0110/Lyrico-Plugins/blob/4a5c51182451553c88da9908d8510f9e8394114b/netease/source.js#L305-L361)。

## 宿主接口和保存

见 [Ktor 路由](../src/main/kotlin/com/youmy/library/scraping/ScrapingRoutes.kt) 和 [共享类型](../packages/shared/src/library.ts)。下表省略 `/api/v1`。设置要求 `PLUGINS_MANAGE`，其他操作要求 `METADATA_EDIT`。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /metadata/providers` | 获取已启用的来源和默认值 |
| `GET/PUT /libraries/settings/metadata-providers` | 管理全局来源设置，更新时清空临时结果 |
| `POST /tracks/{id}/scrape/search` | 输入 providerId、keyword、page、revision，按源返回候选摘要和 candidateId |
| `POST /tracks/{id}/scrape/resolve` | 输入 candidateId 和 revision，并行查详情、歌词，校验封面，返回 resultId、内容及失败项 |
| `GET /tracks/{id}/scrape/covers/{key}?revision=…` | 使用 resultId 获取当前用户选中版本的封面 |
| `POST /tracks/{id}/scrape/preview` | 输入 revision 和 choices，键为字段名，值为 resultId。省略项沿用本地编辑规则。返回差异与 previewId |
| `POST /tracks/{id}/scrape/apply` | 输入 previewId 和 revision，确认后返回 TrackMetadata |

[临时缓存](../src/main/kotlin/com/youmy/library/scraping/ScrapeCache.kt) 将候选、结果及预览绑定至用户、曲目和版本。有效期 10 分钟，最多 512 项，按估算数据量限制为 32 MiB。重启、淘汰或失效后需要重新搜索。平台 ID 与 URL 仅在后端短期使用，前端只能提交本次结果的标识。

[保存服务](../src/main/kotlin/com/youmy/library/scraping/ScrapingService.kt) 在写事务外完成网络请求和图像校验，确认时复用现有内容寻址封面存储。曲目变更、主歌词、关系、索引和审计在一次写事务中提交，重新检查预览及版本，成功只增加一次 revision。失败时已落盘且未被引用的封面可能留在缓存中。手动确认按 MANUAL 处理，自动刮削策略仍独立生效。

## 验证

在仓库根目录执行，联网测试会向两个平台发送固定曲名与歌手，检查搜索、详情、主歌词及封面解码。

```sh
sh gradlew test buildFatJar
apps/web/node_modules/.bin/tsc -p packages/metadata-plugins/tsconfig.json
MIUSK_TEST_PROVIDERS=1 sh gradlew :test --tests '*ProviderSmokeTest' --rerun-tasks
```

[插件测试](../src/test/kotlin/com/youmy/ProviderSmokeTest.kt) 默认使用固定响应。[曲库测试](../src/test/kotlin/com/youmy/ScrapingTest.kt) 覆盖来源权限、过期与容量限制、双源混选、重复提交、全量重扫、来源停用和索引故障回滚。
