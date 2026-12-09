# agent-roster

**一块看板，看清电脑上所有 AI 编程助手的终端。** 开了十个 Claude Code、两个 Codex、一个 Antigravity：哪个还在干活，哪个已经做完在等你，哪个卡在权限确认上，一眼就知道。点一下卡片就跳到对应的终端标签页。

[English](./README.md)

<p align="center"><img src="assets/demo.gif" alt="agent-roster 网页看板：会话按等你批准、轮到你、工作中、闲置分组，点击卡片跳到对应终端" width="768"></p>

## 特点

- **零配置**：不用装 hook，不用改启动方式。直接读取各个 CLI 本来就会写的文件（`~/.claude/sessions`、对话记录、`~/.codex/sessions`、`~/.gemini/antigravity-cli`）和进程表。
- **各种启动方式都能识别**：通过代理或包装器（Headroom、LiteLLM、网关）启动的、第二个账号目录（`CLAUDE_CONFIG_DIR`、`~/.claude-work`）、Cursor / VS Code 内置终端、Terminal.app、iTerm2、tmux，全部显示。“线路”一栏标明每个会话走的是哪个代理。
- **五种状态**：⛔ 等你批准 · 🟡 轮到你了 · 🟢 工作中 · 💤 闲置（45 分钟以上）· ⚪ 运行中（读不到对话记录的助手）。
- **一键跳转**：Terminal.app 和 iTerm2 按 tty 精确切到对应标签页；Cursor / VS Code 里的会话会把对应项目窗口提到最前。
- **零依赖**，Node 18+，macOS（Linux 可用，但没有跳转功能）。

## 用法

```bash
npm install -g github:glassboxlab/agent-roster   # 尚未发布到 npm；也可在下面任一行前加 npx github:glassboxlab/
agent-roster                        # 表格，需要你处理的排最前
agent-roster --watch --notify       # 实时刷新，有会话等你时弹 macOS 通知
agent-roster --serve                # 网页看板 http://127.0.0.1:4320
agent-roster --json                 # 给脚本、状态栏、仪表盘用
agent-roster focus <pid>            # 把该会话的标签页切到最前
agent-roster --demo --serve         # 用示例数据试用看板
```

## 隐私

所有数据都留在本机。网页看板只监听 127.0.0.1，跳转接口需要自定义请求头，其他网页无法触发。

## 许可

MIT
