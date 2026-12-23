# 其他 AI 工具怎么接入「刘海待办」的完成提醒

刘海待办自带一键接入的三个：**Claude Code、Codex、Gemini CLI**（在 App 里「AI 助手 → 完成提醒」点「接入」）。
如果你用的是别的 AI 编程工具（Cursor、Aider、opencode、Copilot CLI、Qwen Code、Cline……），只要它能挂在「任务结束时执行一条命令」，就能接进来，不用改刘海待办。

## 原理

刘海待办在**本机**开了一个小接口：

```
http://127.0.0.1:43822/agent/<工具名>/<事件>
```

- 只监听 127.0.0.1，外网访问不到，也不会上传任何内容。
- `<工具名>` 你自己起，1–24 个字母/数字/`. _ -`（比如 `cursor`、`aider`、`continue`），会显示在刘海和列表里；显示时统一转成小写。
- `<事件>` 只能是三种：
  - `start`：开始干活（只更新状态，不弹提醒）
  - `done`：做完了 → 刘海从两侧长出来显示「✓ 完成了」
  - `wait`：需要你确认 → 显示「等你确认」（停留时间更长）

请求体是 JSON，随便给，能认下面这几个字段（有哪个用哪个）：

| 字段 | 含义 |
|---|---|
| `title` | 一句话说明（最优先） |
| `last_assistant_message` | 模型最后一条回复的文本 |
| `prompt_response` | 同上（Gemini CLI 的叫法） |
| `message` | 需要你确认时的提示文字 |
| `cwd` | 工作目录，会显示在列表里 |
| `session_id` | 会话 ID，用来区分同一工具的多个任务 |

## 最小接法：一条 curl

做完时执行：

```sh
printf '{"title":"任务完成","cwd":"%s"}' "$PWD" \
  | curl -s -m 1 -X POST -H 'Content-Type: application/json' --data-binary @- \
    http://127.0.0.1:43822/agent/aider/done
```

换成 `wait` 就是"等我确认"。`start` 可以不发。

测试是否通了（不用开 App 也行，开了才会显示）：

```sh
curl -s -m 1 -X POST -H 'Content-Type: application/json' \
  -d '{"title":"测试"}' http://127.0.0.1:43822/agent/mytool/done
```

返回 `204` 就说明发出去了；返回 `404` 说明路径写错了（工具名只能是字母/数字/`. _ -`，事件只能是 start/done/wait）。

## 现成的钩子脚本

点过任意一个「接入」之后，应用会在 `~/.notchtodo/agent-notify.sh` 放一个脚本，它做的就是上面那条 curl，并且**永远安静退出**，不会卡住你的工具：

```sh
~/.notchtodo/agent-notify.sh 工具名 done              # JSON 从 stdin 读
~/.notchtodo/agent-notify.sh 工具名 done '{"title":"好了"}'   # 或者直接给
```

没点过「接入」也没关系，把这段复制成 `~/.notchtodo/agent-notify.sh` 再 `chmod +x` 也能用：

```sh
#!/bin/sh
SRC="$1"; EV="$2"
if [ -n "$3" ]; then BODY="$3"; else BODY=$(cat 2>/dev/null); fi
printf '%s' "$BODY" | curl -s -m 1 -X POST -H 'Content-Type: application/json' --data-binary @- \
  "http://127.0.0.1:43822/agent/$SRC/$EV" >/dev/null 2>&1
exit 0
```

## 几个常见工具的挂法

**Aider**（它支持 `--notify` 命令，会把消息作为最后一个参数传进去）：

```sh
aider --notify-command 'sh -c "printf \"{\\\"title\\\":\\\"aider 完成\\\"}\" | ~/.notchtodo/agent-notify.sh aider done"'
```

**opencode**：在它支持插件/hook 的地方调用 `~/.notchtodo/agent-notify.sh opencode done`。

**Cursor / Windsurf**：这类编辑器的 Agent 面板一般没有可直接执行的 shell 钩子。这种情况只能做到"看得见在跑"，收不到完成提醒——如果你有它的 hook/规则文件能力（比如把一段命令写进它的 hooks 配置），挂法和上面一样。

**任何自己写的脚本**：跑完最后加一行 `~/.notchtodo/agent-notify.sh 我的脚本 done`。

## 能看到但收不到提醒的情况

App 里的「正在运行」是看电脑上的进程，只认目前写进去的那些程序名。如果你的工具不在这份名单里，它**不会**出现在"正在运行"，但只要你按上面的方式挂了钩子，完成提醒照样会弹。

## 注意

- 工具名大小写不敏感（`Cursor` 和 `cursor` 是同一个）。
- 同一时刻只显示一条刘海提醒，后来的会顶掉前一条。
- 面板展开时不弹刘海提醒，记录仍然会进「AI 助手 → 最近完成」。
- 事件里能带 `session_id` 就带上，同一文件夹里跑多个任务时状态不会互相盖。
