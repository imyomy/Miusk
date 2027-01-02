# Miusk 文档

第一次安装？从[快速部署](../README.md#快速部署docker)开始。

## 使用曲库

- [曲库使用指南](library.md)：用歌词找歌、批量编辑标签、管理封面和歌词。
- [在线匹配](library.md#在线匹配)：安装音乐来源，选择要保存的歌曲信息。
- [修改音乐文件](library.md#封面歌词与文件写回)：了解哪些改动会写入原文件，以及如何恢复备份。

## 维护服务器

- [远程访问](operations.md)：在 NAS 上注册管理员，配置 HTTPS。
- [升级](operations.md#升级)与[备份和恢复](operations.md#备份与恢复)：保留账号、歌单、播放记录和封面。

## 开发

- [开发与发布](development.md)：从源码运行 Miusk 后端、构建与发布镜像、以及对接独立客户端仓库 [`miusk-client`](https://github.com/imyomy/miusk-client) 进行 Web/Electron 联调与验收。
- [远程访问与部署边界](development.md#部署边界静态-web跨源-corshttps-与局域网)：同源/跨源、CORS、HTTPS、局域网与标签页会话说明。
- [OpenSubsonic 音频播放](development.md#opensubsonic-音频播放)：原文件播放、转码和跳转参数。
- [miusk-plugins](https://github.com/imyomy/miusk-plugins)：在线元数据插件的安装、开发与宿主接口文档。
