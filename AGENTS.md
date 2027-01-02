# Miusk — Repository Guide for Agents

## 项目定位

基于 Kotlin、**Ktor 3** 与 Netty 的插件化自托管音乐流媒体后端系统，兼容 **OpenSubsonic** 协议（XML/JSON 双格式），配套独立纯 Kotlin 音频标签引擎子模块 **`miusk-tagger`**。

Web 管理后台、Electron 桌面客户端、类型化 API Client 与共享 TS 契约独立维护在 [`miusk-client`](https://github.com/imyomy/miusk-client) 仓库；逐字歌词引擎独立维护在 [`miusk-lyrics`](https://github.com/imyomy/miusk-lyrics) 仓库。

## 子模块指南索引

进入对应目录开展工作时，请优先阅读对应的专属说明文件：

| 范围 | 指南文件 | 主要内容 |
| --- | --- | --- |
| **Ktor 后端**（`src/main`、`src/test`、Gradle / Docker） | [src/AGENTS.md](src/AGENTS.md) | 装配顺序、Exposed 1.x / SQLite WAL、音乐库与扫描器、双轨鉴权、OpenAPI、测试隔离 |
| **音频标签引擎**（`miusk-tagger/`） | [miusk-tagger/AGENTS.md](miusk-tagger/AGENTS.md) | 零依赖纯 Kotlin 音频标签解析库、双模式 Gradle 配置与解析规范 |

## 环境与常用命令

[开发与发布](docs/development.md)涵盖源码构建、本地运行、镜像发布、接口和转码参数。曲库使用、服务器维护和插件开发见[文档目录](docs/README.md)。

首次检出后执行 `git submodule update --init --recursive`，确保 Gradle 和 Docker 构建能读取 `miusk-tagger` 源码。

- **JDK / Gradle**：JVM Toolchain 21（根目录通过 `sh ./gradlew` 执行构建与测试）。
  - `sh ./gradlew test`：运行全量后端测试
  - `sh ./gradlew -p miusk-tagger clean build`：独立模式校验 `miusk-tagger`
  - `sh ./gradlew buildFatJar`：生成可执行 Fat JAR（`build/libs/miusk.jar`）
  - `sh ./gradlew run`：本地启动后端服务（默认 `0.0.0.0:8080`）
- **容器打包**：可通过 `docker build .` 构建后端容器镜像。

## 顶层目录结构

```text
Miusk/
├── AGENTS.md                            # 仓库总览（本文件）
├── build.gradle.kts / settings.gradle.kts / gradle/libs.versions.toml
├── Dockerfile / docker-compose.yml / .dockerignore / .env.example
├── deploy/release/                      # 发布 Compose、低内存覆盖与备份脚本
├── docs/                                # 用户、运维与开发文档
├── miusk-tagger/                        # 独立纯 Kotlin 音频标签引擎子模块（imyomy/miusk-tagger）
└── src/                                 # Ktor 后端源码与测试（见 src/AGENTS.md）
```

## 跨仓库关键约定

1. **前后端对接与部署**：
   - Ktor 提供原生 API 与 OpenSubsonic；客户端（`miusk-client` 中的 Web SPA 与 Electron 桌面端）全部业务请求通过 `@miusk/api-client` 直连 Ktor 服务器，不使用 SSR、Web BFF 或 HttpOnly Cookie 会话。
   - 后端支持通过显式 `MIUSK_WEB_DIR` 可选同源托管独立构建的 Web 静态产物 `dist/`（默认关闭，保留 API-only `GET /`）。
   - 跨源部署需配置 `MIUSK_CORS_ALLOWED_HOSTS`；反向代理场景下按需配置 `MIUSK_TRUSTED_PROXIES`。
2. **音频标签引擎**：`miusk-tagger/` 为自研纯 Kotlin 零运行时依赖库，支持 MP3、FLAC、MP4/M4A、Ogg（Vorbis、Opus、FLAC）、AAC（ADTS）、WAV（含 RF64/BW64）与 DSF 的解析，支持标准 FLAC、MP3 与 RIFF WAV 的校验、备份与原子写回；以 Git Submodule 方式维护。
3. **音乐库与扫描**：`page.yomy.library` 负责本地曲库扫描、封面与歌词、元数据编辑与字段锁、SQLite FTS5 `trigram` 检索（1–2 字短词回退 `LIKE`）。收藏、歌单和播放记录在 `page.yomy.collection`，OpenSubsonic 路由在 `page.yomy.subsonic`。
4. **契约一致性**：修改后端 DTO、枚举、错误码、OpenAPI 或审计事件时，须注意同步更新 [`miusk-client`](https://github.com/imyomy/miusk-client) 中的 `packages/shared/src/` 与 `@miusk/api-client`。
5. **环境变量同步**：新增后端配置项时，须同步更新 `src/main/resources/application.yaml`、`src/main/kotlin/page/yomy/config/AppConfig.kt`、`.env.example`、`Dockerfile`、`docker-compose.yml` 与 `deploy/release/` 对应配置。
