# Top Todo（刘海待办）

简体中文 | [English](./README_EN.md)

**常驻 macOS 屏幕顶部刘海区域的轻量级待办、笔记、周报与 AI 助手提醒工具。**

随手记下待办与进展，周五自动整理周报；接入 Claude Code、Codex、Gemini CLI、Antigravity 等 AI 编程工具后，任务完成或等待确认时会在刘海处弹出轻量提醒卡片。数据完全保存在本地，隐私可控。

---

## 直接下载安装（推荐）

无需配置开发环境，直接前往 **[Releases 最新版本页面](https://github.com/xiaoxiaomei0420-cmd/TopTodo/releases/latest)** 下载 `.dmg` 安装包：

- **Apple 芯片（M1 / M2 / M3 / M4）**：下载 `TopTodo-x.x.x-arm64.dmg`
- **Intel 芯片**：下载 `TopTodo-x.x.x-x64.dmg`
  > 不确定芯片型号？点击 Mac 左上角 ** → 关于本机**，查看「芯片 / 处理器」一行。

### 安装步骤
1. 双击下载好的 `.dmg` 文件，将 **Top Todo**（安装包内应用文件为 `NotchTodo.app`）拖进 **Applications（应用程序）** 文件夹。
2. 由于个人开源软件未购买 Apple 开发者公证，**首次打开**如系统提示「已损坏，无法打开」或「无法验证开发者」，请打开「终端」粘贴并回车执行下面这行命令（只需执行一次）：
   ```bash
   xattr -dr com.apple.quarantine /Applications/NotchTodo.app
   ```
3. 之后即可像普通软件一样打开，点击屏幕顶部刘海区域或按 `⌥ Space` 即可展开使用。

---

## 核心特性

- **原生刘海交互**：贴合 macOS 物理刘海尺寸（无刘海 Mac 自动回退为顶部窄条），点击刘海区域、菜单栏图标或按 `⌥ Space` 即可平滑展开/收起。
- **工作 / 学习待办与配图**：支持自然语言时间与 `#项目` 标签，输入框直接 `⌘V` 粘贴截图/图片，悬停预览大图；设置中可一键切换「学习叫法」（工作 → 学习、项目 → 课程、周报 → 学习回顾）。
- **随手笔记**：快速记录灵感与会议要点，支持一键转为待办、按 `#标签` 自动汇总进周报，以及单条定时提醒。
- **按周归档与 AI 周报润色**：每周自动开启新周报并保留往期记录；支持配置 DeepSeek 或任意 OpenAI / Claude 兼容接口进行周报润色（API Key 使用系统加密独立存储，不写入明文数据或备份）。
- **AI 编程助手刘海提醒**：内置 **Claude Code、Codex、Gemini CLI、Antigravity** 一键接入（自动备份配置、随时可移除），并提供本机 `127.0.0.1:43822` HTTP Hook 供 Aider、opencode、自定义脚本等接入。
- **生活待办与常用链接**：独立生活待办卡片（支持自定义分类）与常用网站快捷入口，工作日/非工作日自动切换默认视图（可在设置关闭）。
- **本地优先**：所有数据保存在 `~/Library/Application Support/NotchTodo/data.json`，每日自动保留最近 7 天备份。

---

## 快速开始

### 环境要求

- **操作系统**：macOS 11 及以上（同时支持 Apple Silicon 与 Intel 芯片）
- **运行环境**：[Node.js](https://nodejs.org/) 18+（推荐 LTS）

### 安装并运行

```bash
# 1. 克隆仓库
git clone https://github.com/xiaoxiaomei0420-cmd/TopTodo.git
cd TopTodo

# 2. 安装依赖
npm install

# 3. 开发模式启动
npm start
```

> **提示**：国内网络环境如遇 `npm install` 或 Electron 下载缓慢，可在本地添加 `.npmrc` 配置国内镜像源（如 `npmmirror.com`）。

### 打包为 macOS `.dmg` 安装包

```bash
npm run dist
```

打包完成后可在 `dist/` 目录下找到生成的 `.dmg` 安装包，将 **Top Todo**（`NotchTodo.app`）拖入「应用程序」即可像普通软件一样运行，并支持在菜单栏开启「开机自动启动」。

> 由于未进行 Apple 开发者公证，如首次打开提示“无法验证开发者”或“已损坏”，请在终端执行：
> ```bash
> xattr -dr com.apple.quarantine /Applications/NotchTodo.app
> ```

### 运行单元测试

```bash
npm test
```

---

## 常用操作

| 操作 | 方式 |
| --- | --- |
| 展开 / 收起面板 | 点击顶部刘海区域 / 按 `⌥ Space` / 点击菜单栏图标 / 按 `Esc` |
| 添加待办或进展 | 底部输入框直接输入，支持 `#项目名` 与时间 |
| 为条目配图 | 输入框中直接 `⌘V` 粘贴图片或截图 |
| 编辑 / 删除 | 双击文字编辑，悬停点击 `×` 删除（支持底部撤销） |
| 接入 AI 提醒 | 左侧「AI 助手」页点击一键接入，重启对应工具即可生效 |

---

## 更多文档

- [完整使用说明](./使用说明.md)
- [其他 AI 工具怎么接入完成提醒](./其他%20AI%20工具怎么接入.md)

---

## 项目结构

```text
.
├── main.js                   # Electron 主进程（窗口、刘海定位、本地持久化、IPC）
├── preload.js                # 主窗口预加载脚本
├── index.html                # 主面板界面与前端逻辑
├── trigger.html / trigger.js # 刘海触发条与 AI 提醒卡片浮窗
├── trigger-preload.js        # 触发浮窗预加载脚本
├── notch-geometry.js         # 物理刘海与多显示器坐标计算
├── agents.js                 # AI 编程助手进程识别、Hook 接入与本地提醒服务
├── ai-client.js              # 周报 AI 润色客户端（支持 OpenAI / Claude 兼容协议）
├── build/                    # 菜单栏图标与内置常用网站图标
├── docs/                     # 内置 HTML 版使用说明与接入指南
└── tests/                    # Node.js 原生单元测试
```

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。
