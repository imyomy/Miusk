# 远程访问与数据恢复

以下说明适用于[发布版安装](../README.md#快速部署docker)。

## 首次访问

如果 Miusk 装在没有浏览器的服务器或 NAS 上，且已开启 SSH，在自己的电脑上执行以下命令。将 `user` 和 IP 地址换成服务器的登录用户名和地址：

```sh
ssh -N -L 3000:127.0.0.1:3000 user@192.168.1.20
```

保持终端打开，在这台电脑上访问 `http://127.0.0.1:3000`，注册管理员。完成后按 `Ctrl+C` 关闭隧道。

## 客户端地址与 HTTPS 反代

将网站域名通过 HTTPS 反向代理到 Web 端口（默认 `3000`）。Web 容器内 Caddy 提供静态 SPA，并把同源 `/api/*` 透明反代到后端；播放器/OpenSubsonic 客户端使用的域名仍可反向代理到后端端口（默认 `8080`）。入口代理应为 `/api/` 关闭响应缓冲，以保留扫描 SSE 与音频 Range 的实时性（Compose 内 Caddy 已按流式转发）。

- Web 直连时留空 `MIUSK_WEB_TRUSTED_PROXIES`。Caddy 会忽略不可信客户端传入的 `X-Forwarded-For/Host/Proto`，使用 TCP 对端地址。
- 通过外部反代接入时，将 **Web Caddy 实际看到的反代 IP** 写入 `MIUSK_WEB_TRUSTED_PROXIES`（逗号分隔的 IP，启动脚本会转换为 Caddy 地址列表）。入口代理必须覆盖 `X-Forwarded-Host` 和 `X-Forwarded-Proto`，并将已核实的客户端地址放在 `X-Forwarded-For` 最右侧；Caddy 使用严格解析只接受该最右地址，多级代理需在最后一跳先解析出真实地址。不使用 Cookie 会话，无需设置 Cookie Secure 选项。
- 如需按客户端地址审计和限流，将 **后端实际看到的 Web IP** 加入 `MIUSK_TRUSTED_PROXIES`。可用下面的命令查看当前 Web 容器地址。修改 `.env` 后运行 `docker compose up -d` 并在会话列表核对地址。容器重建后 IP 可能变化，需重新核对。留空时后端只认直连地址，Web 用户共享限流额度。
- 只信任受控入口。若 Docker 网关或 NAT 使直连用户和代理共用来源 IP，先限制 Web 端口仅供代理访问。不要把普通客户端所在网段加入信任列表。
- 若不自托管 Web 镜像，也可把同一份 `apps/web/dist` 纯静态托管在 Cloudflare Workers Static Assets 或独立静态站：它不中转 API，第一次连接时要在登录页填写并确认后端地址；跨源需在 Ktor 配置 `MIUSK_CORS_ALLOWED_HOSTS`，HTTPS 页面不能访问 HTTP 局域网地址。Ktor 自身也可通过显式 `MIUSK_WEB_DIR` 托管 `dist/`（默认关闭）。

```bash
docker inspect --format '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(docker compose ps -q miusk-web)"
```

## 升级

从 Alpha.1 升级时，先备份数据（见下节），再同步新版本的 Compose 文件并保留本地配置。已有 HTTPS 反代部署需按上节设置 `MIUSK_WEB_TRUSTED_PROXIES`，否则 Web 将忽略转发协议。之后每次升级都先备份，再修改 `.env` 中的 `MIUSK_VERSION` 为新的固定版本（或 `alpha`），然后：

```bash
docker compose pull
docker compose up -d
```

不要使用 `docker compose down -v`；它会删除 `/data`、`/plugins`、`/cache` 的命名卷。新版本可能迁移 SQLite 表结构，回退镜像不等于回退数据库；需要回退时使用升级前备份恢复，并重新使用旧版本镜像标签。Web 容器无持久化业务数据，升级只需替换镜像；上传的封面原件和数据库都在后端 `/data`。

## 低内存部署（1 GiB 上限）

默认的 `docker-compose.yml` 保持不变。后端容器限制为 1 GiB、Web 容器限制为 128 MiB 的主机，可额外叠加 [docker-compose.low-memory.yml](../deploy/release/docker-compose.low-memory.yml) 覆盖堆、并发与容器内存上限：

```bash
# 发布 Compose：把 docker-compose.low-memory.yml 放到 docker-compose.yml 同目录后执行
docker compose -f docker-compose.yml -f docker-compose.low-memory.yml up -d
```

本地源码 Compose 从仓库根目录执行时，覆盖文件路径为 `deploy/release/docker-compose.low-memory.yml`：

```bash
docker compose -f docker-compose.yml -f deploy/release/docker-compose.low-memory.yml up -d
```

Compose 不会记住命令行里的 `-f`。之后每次需要重新创建容器的操作（包括 `docker compose pull` 后的 `up -d`、升级、修改 `.env` 后应用）都必须继续带上两个 `-f` 参数，否则会恢复默认配置；仅 `docker compose restart` / `stop` / `start` 沿用当前已创建的容器配置。

该覆盖文件相对默认配置的差异：

- 后端 `mem_limit: 1g`，JVM `-Xms128m -Xmx512m -XX:+UseG1GC -XX:G1PeriodicGCInterval=30000 -XX:+ExitOnOutOfMemoryError`，把一半内存留给元空间、线程、JNI、Cover 解码和 `ffmpeg` 子进程。`G1PeriodicGCInterval=30000` 只会在应用空闲且近期未发生 GC 时机会性触发并发 GC，可能更早归还未使用的堆页，并不保证每 30 秒归还内存。
- `MIUSK_TRANSCODE_CONCURRENCY=1`、`MIUSK_SCAN_CONCURRENCY=2`，避免扫描与多个 `ffmpeg` 转码同时挤占同一 cgroup。
- Web `mem_limit: 128m`、`GOMEMLIMIT=96MiB`（Caddy 静态服务，不再运行 Node）。

### 混合负载验证

部署后建议在接近真实曲库（约 500+ 首）上验证一次：

1. 确认限额生效（容器名与内存值逐行输出）：

   ```bash
   for id in $(docker compose ps -q); do
     docker inspect --format '{{.Name}} {{.HostConfig.Memory}}' "$id"
   done
   ```

   后端应为 `1073741824`，Web 为 `134217728`（也可查看 `docker stats`）。
2. 触发全量扫描，同时用客户端或脚本并发翻看带封面的列表（触发 `size=128/384` 缩略图），并并发发起两个转码流请求。转码使用 `tryAcquire`，第二个请求在编码器满载时会直接失败（返回编码器繁忙错误），不会排队；确认没有并行拉起第二个 `ffmpeg`，且第一个结束时重试第二个可以成功。
3. 期间观察 `docker stats` 与后端 cgroup：`docker compose exec miusk cat /sys/fs/cgroup/memory.events`（或宿主对应的 cgroup 路径）。验收标准是扫描完成且各接口正常，`oom_kill` 保持为 0，`memory.peak` 与 `memory.max` 仍有可见余量；结束后 `docker compose ps` 无重启。

### 风险与调整

- 512 MiB 堆小于默认的 `MaxRAMPercentage=75`（1 GiB 时约 768 MiB），超大曲库的扫描、检索或大量并发封面首次生成可能更早触发 GC 或 `OutOfMemoryError`；`-XX:+ExitOnOutOfMemoryError` 会让容器退出并由 Compose 自动重启。
- 单转码并发下，编码器满载时同时到达的转码请求会直接失败而不是等待队列；若主要负载是多人同时转码，应提高内存上限或调回 `MIUSK_TRANSCODE_CONCURRENCY=2`。
- JVM 原生内存、缩略图解码与 `ffmpeg` 仍与堆共享 1 GiB cgroup。若 `oom_kill` 增长，优先把后端上限提高到 1.5 GiB，或在 1 GiB 内将 `-Xmx` 降到 448m 并确认扫描与转码仍可用。
- 缩略图磁盘缓存随内容哈希与有限尺寸集合增长，位于 `/cache/thumbnails`，可安全清空重建；仍应监控 `/cache` 磁盘占用。

## 备份与恢复

需要停服备份实际使用的数据库、数据目录、封面原件和必要配置。发布 Compose 的 `/data`、`/plugins`、`/cache` 位于 Docker 命名卷，只读音乐目录是默认 `./music` 的 bind 挂载；本地源码 Compose 默认使用 `./volumes/*` bind 目录。Web 容器不保存业务数据，但升级时也需一并保留 `.env` 与 `docker-compose.yml`。**禁止用 `docker compose down -v` 清理或停服**，`-v` 会删除发布 Compose 的数据卷。默认内容如下：

- `/data`（`MIUSK_DATA_DIR`）：`miusk.db` 及同目录的 WAL/SHM 文件、`.jwt-secret`、`.subsonic-key` 等运行配置，以及 `artworks/` 中不可重建的封面原件。封面原件现保存在数据目录；旧版本放在 `/cache/artworks` 的图片会在启动时校验后复制迁移到 `/data/artworks`，旧缓存文件不会被删除，迁移失败会在下次启动重试。升级后在确认旧缓存中的图片已完整迁移并核对之前，仍须把 `/cache/artworks` 纳入备份。
- `/plugins`（`MIUSK_PLUGINS_DIR`）：本地插件目录。从仓库安装的插件设置和代码保存在数据库中；通过该目录提供的本地插件文件按需一并备份。
- 音乐目录与 `.lrc`、侧车封面等旁车文件请单独保存；音频原目录中的 `.miusk-*.bak` 只用于单文件写回恢复，不能替代完整备份。
- `/cache`（`MIUSK_CACHE_DIR`）仅用于可重建的临时缓存和缩略图，不能替代 `/data/artworks` 中的封面原件。配置和环境变量（`.env` 等）也需一并保存。
- `.jwt-secret`、`.subsonic-key` 等隐藏文件默认权限为 `600`，属于容器镜像内的运行用户 `miusk` 而不是宿主机当前用户。

### 使用脚本备份

将 [backup.sh](../deploy/release/backup.sh) 下载到 `docker-compose.yml` 所在目录，在该目录执行：

```bash
sh backup.sh
```

脚本仅备份 `/data`，包括隐藏密钥、SQLite 和封面原件。脚本会停止正在运行的后端，以只读方式挂载卷，检查压缩包可读后才生成 `backup/miusk-data-*.tgz`，权限为 `600`，同名文件不会被覆盖。正常完成或出错时都会尝试恢复原来的运行状态。请确认脚本成功退出，另存归档和配置。已有旧归档也请核对权限。

如使用 `/plugins` 中的本地插件文件，请按同样方式另存归档；从仓库安装的插件及其设置保存在数据库内，已包含在 `/data` 归档中。

### 手动备份

Alpha.1 的发布附件没有备份脚本。可以在安装目录执行以下命令。先停服，确认成功后再复制数据：

```sh
docker compose stop miusk
```

```sh
umask 077
mkdir -p backup
archive="backup/miusk-data-$(date +%Y%m%d-%H%M%S).tgz"
docker compose run --rm --no-deps -T --entrypoint tar miusk -C /data -czf - . > "$archive" &&
  tar -tzf "$archive" > /dev/null && echo "备份成功：$archive"
```

无论备份是否成功，都要运行 `docker compose start miusk` 恢复服务。没有看到「备份成功」时，请先排查错误，暂缓升级。

### 恢复数据

恢复时必须恢复到全新的空数据卷，不要在旧卷上直接解压覆盖（归档中不存在的旧数据库/WAL 文件会残留）。以下示例在独立目录和独立 Compose 项目中先创建空容器与空卷，再在不启动旧项目的情况下导入归档；若旧项目仍占用端口，先停止旧项目，或修改恢复目录 `.env` 的端口后再启动：

```bash
mkdir -p miusk-restore && cd miusk-restore
cp /path/to/miusk/docker-compose.yml .
cp /path/to/miusk/.env .
# 如旧项目仍在运行，先修改此目录 .env 中的 MIUSK_PORT / MIUSK_WEB_PORT
docker compose up --no-start miusk
CID="$(docker compose ps -aq miusk)"
IMAGE="ghcr.io/iyoumy/miusk:$(sed -n 's/^MIUSK_VERSION=//p' .env)"
docker run --rm -i --volumes-from "$CID" --entrypoint tar "$IMAGE" -C /data -xzf - < /path/to/backup/miusk-data-YYYYMMDD-HHMMSS.tgz
docker compose up -d
```

恢复时可先用 `docker compose exec miusk ls -la /data` 核对隐藏文件与 `artworks/` 已恢复。本地源码 Compose 使用 `./volumes/*` 目录时，用 `sudo` 或可读取 `miusk` 用户文件的账号复制整个目录并保留隐藏文件；不要只复制 `miusk.db` 而漏掉 WAL/SHM、密钥和封面原件。

恢复后建议核对曲目身份、字段锁、手动歌词、封面原件、收藏、歌单顺序、播放历史和登录配置是否完整。
