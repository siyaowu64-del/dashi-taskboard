# 大事 Taskboard / Dashi Taskboard

> 把 Codex 对话洪流变成按功能组织、能够直接执行的任务流。

Dashi Taskboard 是一个本地优先的开源 Codex 插件。它在 Codex 内打开全屏四列看板，将散落在不同任务里的同一功能讨论、决策和修改历史汇聚到一张卡片中。

![Dashi Taskboard concept](docs/dashi-taskboard-concept.png)

## 为什么

长对话擅长推进当下，却不擅长保存功能脉络。Dashi 不要求人持续整理：不确定的内容静默进入积压事项，成熟的任务进入待办；拖到进行中后，插件会用该功能的结构化历史创建一个聚焦的 Codex 执行任务。执行完成后进入审核中，通过即归档。

## 第一版能力

- 四列固定工作流：积压事项、待办、进行中、审核中
- 鼠标、触摸与 `Alt + ←/→` 键盘移动卡片
- 本地 SQLite 持久化，数据不上传到独立服务
- 扫描 Codex 历史任务，跨对话自动归并同一功能
- 低置信度内容静默进入“待整理”积压区
- 拖入进行中时，通过 Codex App Server 自动创建执行任务
- 执行完成自动进入审核中；支持继续修改或通过归档
- RSS/Atom 内容源、关键词过滤与内容指纹去重
- 进行中和审核中的可配置 WIP 上限
- 不需要 OpenAI API Key，也没有独立网站

## 安装与开发

需要 Codex 桌面端和 Node.js 22.5+。

1. 克隆 [GitHub 仓库](https://github.com/siyaowu64-del/dashi-taskboard)。
2. 将仓库放入个人插件目录 `~/plugins/dashi-taskboard`，并把该目录加入 Codex 的个人 marketplace。
3. 安装 `dashi-taskboard@personal`，在 Codex 中启用插件并审查它的本地生命周期钩子。
4. 重开一个 Codex 任务，说“打开我的大事看板”。首次加载时插件会自动申请全屏显示。

Windows PowerShell 示例：

```powershell
git clone https://github.com/siyaowu64-del/dashi-taskboard "$HOME/plugins/dashi-taskboard"
codex plugin add dashi-taskboard@personal
```

如果你是从源码直接开发，也可以在仓库目录运行 MCP 服务：

本地验证：

```sh
npm test
npm run check
python path/to/plugin-creator/scripts/validate_plugin.py .
```

插件使用 Node 内置模块，无 npm 运行时依赖。核心任务数据库位于 Codex 分配的插件数据目录；开发环境回退到 `~/.dashi-taskboard/dashi.sqlite`。

## 隐私和权限

- 扫描功能通过本机 `codex app-server` 的正式历史接口读取 Codex 任务。
- 原始 Codex 对话不会被修改、删除或上传到 Dashi 服务。
- 插件只把关联引用和结构化卡片数据写入本机 SQLite。
- 生命周期钩子只写入“需要扫描”标记，不解析或上传对话正文。
- RSS 同步会访问用户主动配置的内容源。
- 自动执行任务遵循 Codex 自身的沙箱与授权流程。

## English

Dashi Taskboard is a local-first open-source Codex plugin that turns noisy conversations into a feature-centered workflow. It provides a fullscreen four-column board inside Codex, indexes related discussions across tasks, silently sends uncertain matches to backlog, and starts a focused Codex execution task when a card enters **In Progress**.

It stores task data in local SQLite, requires no separate API key, preserves original Codex conversations, supports RSS/Atom inbox rules, WIP limits, review feedback, and a searchable completed archive.

## Contributing

Issues and pull requests are welcome. Please run `npm run check` before opening a PR. Keep the four active workflow states stable and preserve the local-first, low-interruption design philosophy.

## License

[MIT](LICENSE)
