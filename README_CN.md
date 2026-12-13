# agent-roster

**一块看板，看清电脑上所有 AI 编程助手的终端。** 开了十个 Claude Code、两个 Codex、一个 Antigravity：哪个还在干活，哪个已经做完在等你，哪个卡在权限确认上，一眼就知道。点一下卡片就跳到对应的终端标签页。

[English](./README.md)

<p align="center"><img src="assets/demo.gif" alt="agent-roster 网页看板：会话按等你批准、轮到你、工作中、闲置分组，点击卡片跳到对应终端" width="768"></p>

## 特点

- **零配置**：不用装 hook，不用改启动方式。直接读取各个 CLI 本来就会写的文件（`~/.claude/sessions`、对话记录、`~/.codex/sessions`、`~/.gemini/antigravity-cli`）和进程表。
- **各种启动方式都能识别**：通过代理或包装器（Headroom、LiteLLM、网关）启动的、第二个账号目录（`CLAUDE_CONFIG_DIR`、`~/.claude-work`）、Cursor / VS Code 内置终端、Terminal.app、iTerm2、tmux，全部显示。“线路”一栏标明每个会话走的是哪个代理。
- **五种状态**：⛔ 等你批准 · 🟡 轮到你了 · 🟢 工作中 · 💤 闲置（轮到你超过 45 分钟）· ⚪ 运行中（读不到状态的助手，比如 Gemini CLI）。
- **一键跳转**：Terminal.app 和 iTerm2 按 tty 精确切到对应标签页；tmux 会选中对应窗格，再切到它所在的终端标签；Cursor / VS Code 里的会话会把对应项目窗口提到最前；其他终端应用会被提到最前。
- **提醒**：`--notify` 在某个会话变成“等你批准”或“轮到你了”时弹桌面通知（每次变化只提醒一次，启动时已经在等的不提醒）。
- **零依赖**，Node 18+，macOS 和 Linux。跳转标签页需要 macOS（tmux 窗格除外）。

## 用法

```bash
npm install -g @glassboxlab/agent-roster   # 也可在下面任一行前加 npx @glassboxlab/
agent-roster                        # 表格，需要你处理的排最前
agent-roster --watch --notify       # 实时刷新，有会话等你时弹桌面通知
agent-roster --serve                # 网页看板 http://127.0.0.1:4320
agent-roster --json                 # 给脚本、状态栏、仪表盘用
agent-roster focus <pid>            # 把该会话的标签页切到最前
agent-roster --demo --serve         # 用示例数据试用看板
```

`--every <秒>` 设置 `--watch` 和 `--notify` 的刷新间隔（默认 2 秒）。额外的 Claude 配置目录如果叫 `~/.claude-*` 会自动发现，否则设置 `AGENT_ROSTER_CLAUDE_DIRS=/path/a:/path/b`。没有任何会话时，会列出查找过的目录以及哪些存在。

## “等你批准”是怎么判断的

Claude Code 和新版 Codex 都不会把“正在等权限确认”写到文件里，所以根据还没有结果的工具调用来推断：

- **Shell 命令**（Claude 的 `Bash`、Codex 的 `shell`/`exec_command`）：调用已过 6 秒，且之后没有启动任何子进程。正在运行的命令一定有 shell 进程，等你点头的没有，所以长时间的构建和测试不会被误判。
- **编辑、写文件等瞬间完成的工具**：过 5 秒。
- **MCP 和未知工具**：过 30 秒。
- **从不判定**：子代理（`Task`/`Agent`）、网页抓取和搜索；子代理自己卡住的调用会从它的对话记录里检查。

这些都是带时间阈值的推断：提示出现几秒后才会显示，运行超过 30 秒的 MCP 工具可能短暂显示为等你批准。

## 隐私

所有数据都留在本机，不向任何地方发送。网页看板只监听 127.0.0.1，拒绝 Host 不是 localhost 的请求，跳转接口需要自定义请求头，其他网页无法触发。

## 许可

MIT
