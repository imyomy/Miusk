# Miusk

Miusk 是一个可以装在自己电脑或 NAS 上的音乐服务器。把它指向存放音乐的文件夹，就能用浏览器或手机上的音乐播放器听歌。音乐文件留在原处。

- 按专辑、艺术家浏览曲库，或用一句歌词找歌。
- 播放音乐、查看同步歌词、收藏歌曲、创建歌单。
- 批量整理歌曲信息，补充封面和歌词。默认只更新曲库，原文件保持不变。

请仅管理你有权使用的音乐。

## 快速部署（Docker）

先安装 Docker 和 Docker Compose。到 [发布页](https://github.com/imyomy/Miusk/releases)下载同一版本的 `docker-compose.yml` 和 `env.example`，放进一个空文件夹。在这个文件夹里打开终端。

1. 复制配置文件：`cp env.example .env`。
2. 打开 `.env`，把 `HOST_MUSIC_DIR` 改成音乐文件夹的完整路径，例如 `HOST_MUSIC_DIR=/mnt/music`。也可以保留默认值，在当前文件夹下创建 `music` 目录并放入歌曲。
3. 运行 `docker compose up -d` 启动 Miusk。
4. 在运行 Miusk 的电脑上打开 [网页版](http://127.0.0.1:3000)，注册第一个账号。**这个账号就是管理员**，默认不再允许其他人自行注册。
5. 进入「曲库」，手动开始扫描。扫描完成后，选一首歌就能播放。

网页版由浏览器直接连接 Miusk 服务器。同一标签页刷新后会自动恢复有效会话；退出登录、会话失效或单独打开新标签页时需要重新登录。默认 Compose 由 Web 容器（Caddy）同源提供网页并把 `/api/*` 转发到后端；如果网页与后端部署在不同域名，第一次打开登录页时需要在「服务器地址」填写并确认后端地址。

装在 NAS 上？默认只有服务器本机能访问。可以先通过 [SSH 隧道](docs/operations.md#首次访问)注册管理员，再按下文开放局域网访问。

## 基础配置

在 `.env` 中修改配置，保存后再次运行 `docker compose up -d` 使其生效。

| 配置项 | 默认值 | 用途 |
| --- | --- | --- |
| `HOST_MUSIC_DIR` | `./music` | 服务器上存放音乐的目录，默认只读 |
| `MIUSK_WEB_PORT` | `3000` | 浏览器访问的端口 |
| `MIUSK_PORT` | `8080` | 音乐播放器连接的端口 |
| `MIUSK_AUTH_ALLOW_REGISTRATION` | `false` | 改为 `true` 后，其他人也能自行注册 |
| `MIUSK_WEB_DIR` | 空 | 可选：由后端同源托管的独立 Web `dist` 目录（Compose 中挂载独立 dist 到 `/web` 后设 `/web`；默认关闭） |
| `MIUSK_WEB_TRUSTED_PROXIES` | 空 | 可选：Web 前置反向代理的精确 IP，逗号分隔；控制真实客户端 IP，详见[远程访问](docs/operations.md#客户端地址与-https-反代) |

## 客户端连接与 OpenSubsonic 支持

Miusk 支持用 OpenSubsonic 客户端浏览、搜索和播放音乐，也能管理收藏和歌单。

假设服务器的局域网地址是 `192.168.1.20`，按需修改 `.env`，把示例地址换成你的服务器地址：

| 从其他设备访问 | 在 `.env` 中设置 | 访问地址 |
| --- | --- | --- |
| 网页版 | `MIUSK_WEB_BIND=192.168.1.20` | `http://192.168.1.20:3000` |
| 音乐播放器 | `MIUSK_BACKEND_BIND=192.168.1.20` | `http://192.168.1.20:8080` |

在网页版「设置」里设置 **Subsonic 应用密码**。在播放器中选择 Subsonic 或 OpenSubsonic，填入上表中的播放器地址、Miusk 用户名和应用密码。网页登录密码不能用于播放器。支持 API Key 的客户端也可以使用在设置中创建的密钥。

以上 HTTP 地址只适合可信的局域网。在外网听歌请先[配置 HTTPS](docs/operations.md#客户端地址与-https-反代)。HTTPS 页面不能直接连接 `http://` 局域网 Miusk（浏览器混合内容限制）；跨域使用独立静态网页时，还需在后端配置允许的 `MIUSK_CORS_ALLOWED_HOSTS`。

除了默认 Compose，可从客户端仓库 [miusk-client](https://github.com/imyomy/miusk-client) 构建 `apps/web/dist` 纯静态产物，部署到 Cloudflare Workers Static Assets、Vercel、任意静态站点，或通过 `MIUSK_WEB_DIR` 交由 Ktor 同源托管；这些静态托管只提供网页文件，不中转 API。桌面客户端（Electron）同样位于 [miusk-client](https://github.com/imyomy/miusk-client)。详见[开发与发布](docs/development.md#部署边界静态-web跨源-corshttps-与局域网)。

## 升级与备份

**先备份，再升级。** 将 [backup.sh](deploy/release/backup.sh) 下载到安装目录，运行 `sh backup.sh`。脚本会短暂停止音乐服务，将数据库、密钥和封面保存到 `backup/`。如果没有脚本，可以[手动备份](docs/operations.md#手动备份)。

请将备份包、`.env`、`docker-compose.yml`、音乐文件和本地插件另存到安全的地方。

确认备份成功后，从[发布页](https://github.com/imyomy/Miusk/releases)下载新版 `docker-compose.yml`，保留自己的 `.env`，按新版 `env.example` 更新 `MIUSK_VERSION`，然后运行：

```sh
docker compose pull
docker compose up -d
```

**不要运行 `docker compose down -v`**，它会删除曲库数据。需要回退时，请用升级前的版本和备份[恢复数据](docs/operations.md#备份与恢复)。

## 许可证

Miusk 目前尚未声明许可证。
