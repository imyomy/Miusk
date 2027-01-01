# Miusk Desktop Client — Agent Guide (`apps/desktop`)

## 定位与架构

`@miusk/desktop` 是基于 Electron 的桌面客户端，直接打包复用 `apps/web/dist` 与 `@miusk/api-client`、`@miusk/shared`，不在桌面端另起独立 UI、SSR 或本地 API 代理层。

- **打包与构建**：Bun（`scripts/build.mjs` 将 `src/main` 与 `src/preload` 打包为 CommonJS `dist/main/index.cjs`、`dist/preload/index.cjs`，并复制 `apps/web/dist` 到 `dist/renderer/`，排除 `sw.js`、`.assetsignore` 与 `.gz`/`.br`）+ `electron-builder`（`electron-builder.yml`，输出 Linux `AppImage`/`deb`、macOS `dmg`/`zip`、Windows `nsis`）。
- **共享契约**：Renderer 与 Preload/Main 共用的 `MiuskDesktopBridge` 及桌面状态类型统一定义在 `packages/shared/src/desktop.ts`；IPC 通道常量仅保留在 `src/shared/ipc.ts`。

## 常用命令

建议在仓库根目录执行：

```bash
bun run dev:desktop        # 编译主进程/Preload，拉起内置 Vite（或接入 MIUSK_DESKTOP_DEV_URL）并启动 Electron
bun run build:desktop      # 构建 @miusk/web 静态产物并打包桌面端 dist/
bun run pack:desktop       # 构建并用 electron-builder 生成未压缩目录包（--dir）
bun run dist:desktop       # 构建并生成当前平台安装包（输出至 apps/desktop/release/）
bun run typecheck:desktop  # TypeScript 类型校验
bun run test:desktop       # 运行桌面端单元测试（protocol / network / session-store / settings-store）
bash scripts/desktop-smoke.sh              # 隔离 Ktor + 真实 Electron 全链路冒烟验收
bash scripts/desktop-smoke.sh --skip-build # 复用已有 apps/desktop/dist 与 build/libs/miusk.jar
SMOKE_PASSWORD_STORE=basic bash scripts/desktop-smoke.sh --skip-build  # 验证无安全后端时的仅内存模式
```

## 目录结构

```text
apps/desktop/
├── package.json                 # @miusk/desktop（Electron 45 + electron-builder）
├── tsconfig.json                # 严格类型配置
├── electron-builder.yml         # 跨平台打包配置（AppImage/deb、dmg/zip、nsis）
├── scripts/
│   ├── build.mjs                # 打包 main/preload 并拷贝图标与 renderer 产物
│   └── dev.mjs                  # 本地开发启动脚本
└── src/
    ├── shared/
    │   └── ipc.ts               # IPC 通道名常量
    ├── preload/
    │   └── index.ts             # 通过 contextBridge 暴露 window.miuskDesktop
    └── main/
        ├── index.ts             # 单实例锁、Linux 启动开关、协议注册、IPC 校验与生命周期
        ├── protocol.ts          # 特权自定义协议 miusk://app（静态资源 + SPA 回退）
        ├── network.ts           # 主进程 probeServer 与限定单服务器版本化 API 前缀的 CORS 适配
        ├── session-store.ts     # safeStorage 异步加密会话落盘、密钥轮换与 Linux 密钥环自动探测
        ├── settings-store.ts    # 窗口位置/尺寸与桌面偏好持久化（settings.json）
        ├── window.ts            # BrowserWindow 创建、沙箱/安全策略与主题同步
        ├── menu.ts              # 应用菜单与播放快捷键
        ├── tray.ts              # 系统托盘（支持 MIUSK_DESKTOP_DISABLE_TRAY=1 禁用）
        └── power.ts             # 播放期间防休眠（powerSaveBlocker）
```

## 关键安全与行为约定

1. **隔离与可信来源**：
   - 渲染进程关闭 Node 集成、开启沙箱，仅通过 `preload/index.ts` 的 `contextBridge` 暴露受控 `window.miuskDesktop`。
   - 生产打包态（`app.isPackaged`）强制忽略 `MIUSK_DESKTOP_DEV_URL`，只通过特权协议 `miusk://app` 加载内置 `dist/renderer/`；`protocol.ts` 拒绝路径穿越、符号链接与非 `GET`/`HEAD` 请求。
   - `index.ts` 对全部 IPC 通道校验 `trusted(event)`（主窗口、主框架与可信源），并对设置、主题、播放状态做运行时类型检查。
2. **网络探测与受控 CORS 适配**：
   - `network.ts` 在主进程执行 `probeServer`，只有探测为 `compatible` 后，才对当前服务器的 `<baseUrl>/api/v<major>/` 前缀执行 CORS 头适配（隔离反向代理子路径，不向其他域名或非 API 路径开放）。
   - 切换服务器、重置连接、主框架导航或渲染进程崩溃时立即撤销旧服务器的 CORS 授权。
3. **加密会话与 Linux 密钥环**：
   - 桌面端不将刷新令牌写入渲染进程 `sessionStorage`，而是经主进程 `session-store.ts` 使用 `safeStorage` 异步接口加密后原子写入 `userData/session.json`（权限 `0o600`），并支持解密时按 `shouldReEncrypt` 轮换密文。
   - **禁止明文落盘**：读取到历史明文文件时直接删除且不用于登录；当 `safeStorage.isAsyncEncryptionAvailable()` 为 `false` 或 Linux 后端为 `basic_text` 时，刷新令牌仅保存在主进程内存中、清除旧磁盘文件并通知前端提示用户「重启应用后请重新登录」。
   - **Linux 密钥环自动探测**：`resolveLinuxPasswordStore()` 在 `app.whenReady()` 之前执行，仅当未显式传入 `--password-store` 且桌面环境不在 Chromium 原生白名单（GNOME/KDE/XFCE/Cinnamon/Deepin/Pantheon/Unity/UKUI）时（如 `niri`、`Hyprland`、`Sway`、`i3`），查询 D-Bus session bus 当前活跃的 `org.freedesktop.DBus.ListNames`（不激活未运行服务），按 `org.freedesktop.secrets`（`gnome-libsecret`）> `org.kde.kwalletd6`（`kwallet6`）> `org.kde.kwalletd5`（`kwallet5`）自动设置 `password-store`。显式 `--password-store=...` 始终优先。
4. **常用环境变量与启动参数**：
   - `MIUSK_SERVER_URL`：可选默认服务器地址（传递给前端作为默认目标）。
   - `MIUSK_DESKTOP_DEV_URL`：开发模式下自定义渲染器 URL（打包态强制忽略）。
   - `MIUSK_DESKTOP_USER_DATA_DIR`：覆写 Electron `userData` 目录（用于隔离测试）。
   - `MIUSK_DESKTOP_DISABLE_TRAY=1`：禁用系统托盘（用于无头或自动化验收）。
   - `ELECTRON_OZONE_PLATFORM_HINT`：Linux 下覆盖默认的 `ozone-platform-hint=auto`。
   - `--password-store=<backend>`：Linux 下显式指定 Chromium 密码后端（如 `basic`、`gnome-libsecret`、`kwallet6`），覆盖自动探测。
