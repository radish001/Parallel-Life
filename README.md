# 如果也有后来

一个 npm 工作区，包含 Cocos Creator 客户端和本地游戏服务。日常开发从这个目录开始；使用 Cocos Creator 时只打开 `client/`。独立 App、微信小游戏、正式 H5 共用这一份 Cocos 工程。

## 在 Orca 中协作

用 Orca 添加本仓库根目录，选择 Codex 作为主协调者。采用[制作人模式 B](docs/决策记录/001-制作人模式.md)：你确定玩法、技术方向和最终体验，Director 负责拆分与交付。根目录 [AGENTS.md](AGENTS.md) 是协作入口；角色和流程文件由任务显式引用，不会自动注册 Bot。

首次可以这样开始：

> 读取 AGENTS.md 和 agents/director.md。对照 P1 验收标准，列出正式 H5 导出前的缺口，给我任务分工与验收计划。先讨论，不改代码，不启动 Worker。

**并行开发前**，请先自行检查并提交基准版本，确保工作树包含所需代码、资源、协议和配置。未提交的文件不会自动进入新分支。启动 Orca 后在其终端用 `orca status --json` 检查运行时。见[功能开发流程](skills/feature-development/SKILL.md)。

启用工作树初始化后，[orca.yaml](orca.yaml) 在新工作树独立安装依赖，不启动服务。不要共享 `app/data/`、`node_modules/`、`client/library/` 或 `client/temp/`。独立联调页可用 `PORT=3211 npm run dev` 等空闲端口；Creator 默认使用 3210/7456，按工作区轮流验证。

## 先跑一次

使用 Node.js 24 和 npm。先用 `node -v` 确认版本；使用 nvm 时在仓库根目录运行 `nvm use`。如果 macOS 已在 `/usr/local/bin` 安装 Node 24，可在当前终端执行 `export PATH="/usr/local/bin:$PATH"` 并复核版本。在 `平行人生/` 执行：

```sh
npm ci --ignore-scripts
npm run dev
```

打开 [本机联调页](http://127.0.0.1:3210/)。首次输入一句虚构介绍，平日地点可填“书店”。打开侧栏，选择「说一句」，填“今天调休”，今天的地点填“家”。刷新后仍在家；「翻一翻」会分别标出亲述和想象。地点需要明确填写，未接入真实模型。

`npm run dev` 在同一个回环端口提供页面和 API。该页面是免编辑器的浏览器联调工具，复用客户端 [Session](client/assets/scripts/Session.ts)，只用书店作场景示意，并非 Cocos 的 H5 构建。改动联调页后刷新即可，改动后端后重启进程。

| 根目录命令 | 用途 |
| --- | --- |
| `npm run dev` | 浏览器联调页、API、Creator 本机预览访问。 |
| `npm start` | 仅启动 API，不开放网页或跨站预览。不要与 `dev` 同时使用同一存档。 |
| `npm run check` | 检查服务、客户端脚本与工具的 TypeScript 类型，不需要编辑器。 |
| `npm test` | 执行服务测试、客户端会话和静态资源访问测试。 |
| `npm run demo` | 用单独的临时存档走完周二、重启、周三，不修改当前存档。 |

按 Ctrl+C 关闭自己启动的服务。默认存档为 `app/data/`，只允许一个服务进程使用，已从 Git 排除。当前是本机单人虚构身份，没有账号鉴权；勿用于真实个人资料或公网部署。`PORT` 可修改端口，修改后需同步修改 `LifeRoot.apiBase`。

## 在 Creator 中打开

1. 在根目录完成依赖安装，保持 `npm run dev` 运行。
2. 用 Cocos Creator **3.8.8** 导入 `client/`，等待生成 `library/`、`temp/` 和图片元数据。打开 [assets/Main.scene](client/assets/Main.scene)。
3. 确认 `LifeRoot` 节点上挂有 [LifeRoot.ts](client/assets/scripts/LifeRoot.ts)，`apiBase` 指向本机端口。场景在运行时创建画布和文字交互，编辑状态不显示运行时 UI。
4. 点击编辑器的浏览器预览，或在编辑器运行时[直接预览 Main 场景](http://localhost:7456/?scene=2f10eeaf-826e-40e1-bec0-5030b8dcb298)。直接访问端口根路径会预览当前场景，未选择场景时可能为空白。联调服务只额外接受 `http://localhost:7456` 与 `http://127.0.0.1:7456` 两个本机预览来源。

**验证边界：** 免编辑器联调页已测试。Creator 3.8.8 在 macOS 上已导入工程，使用独立测试存档验证了 Main 场景的浏览器预览、中文输入、创建与刷新恢复。尚未验证正式 H5 导出、微信开发者工具及 iOS、Android 真机。手机上的 `127.0.0.1` 指向手机自己；真机联调需要另行配置有访问控制的 HTTPS 测试服务，不能把本机单人存档直接暴露出去。

## 目录

| 路径 | 职责 |
| --- | --- |
| [client/assets](client/assets/) | Creator 场景、脚本、资源。只在此处维护正式游戏客户端。 |
| [client/preview](client/preview/) | 本机浏览器联调入口，不打入 Creator 游戏。 |
| [app](app/README.md) | Fastify 及 PGlite，管理时钟、人物、事件和回执。 |
| [shared/protocol.ts](shared/protocol.ts) | 客户端与服务端共用的 JSON 类型，仅在编译时引用。 |
| [tools](tools/) | 联调服务器和跨端会话测试。 |
| [app/sql](app/sql/) | 服务端建表脚本与可回滚的 SQL 验收样例。 |
| [游戏策划](docs/游戏策划/游戏策划草稿.md) | 玩法、纸面原型、书店试样与分镜。 |
| [技术架构](docs/技术架构/技术选型.md) | 技术路线、存储设计与使用独立依赖的历史推演试验。 |
| [决策记录](docs/决策记录/) · [验收标准](docs/验收标准/README.md) | 制作人确认事项与按阶段划分的体验检查。 |
| [agents](agents/) · [skills](skills/) | 角色职责与开发、预览、评估、审查流程。 |

参考：[存储设计](docs/技术架构/领域模型与存储.md) · [旧书店试样](docs/游戏策划/打烊之前.html)。旧试样的数据仍在浏览器中，不会自动导入新工程。
