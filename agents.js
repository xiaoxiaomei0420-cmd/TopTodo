// AI 编程助手监控：Claude Code / Codex / Gemini CLI / Antigravity
// 1) 本机通知接口：只监听 127.0.0.1，钩子脚本在任务完成 / 等你确认时 POST 过来
// 2) 一键接入：往三个工具的配置里加钩子（改前自动备份，可一键移除）
// 3) 进程扫描：看现在电脑里开着哪些（终端 / 桌面 App / 编辑器插件）
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const PORT = Number(process.env.NOTCHTODO_AGENT_PORT || 43822);  // TO-DO Panel 用 43821，这里错开，两个可以同时装
const MARK = '.notchtodo/agent-notify.sh';
const HOME = () => os.homedir();
const hookDir = () => path.join(HOME(), '.notchtodo');
const hookScript = () => path.join(hookDir(), 'agent-notify.sh');
const codexPrev = () => path.join(hookDir(), 'codex-prev.sh');

const SCRIPT = `#!/bin/sh
# 刘海待办（NotchTodo）的 AI 助手完成提醒钩子。用法：agent-notify.sh 工具 事件 [JSON]
# 必须安静地成功退出，不能影响 Claude Code / Codex / Gemini / Antigravity 本身。
SRC="$1"; EV="$2"
if [ -n "$3" ]; then BODY="$3"; else BODY=$(cat 2>/dev/null); fi
if [ "$SRC" = "codex" ] && [ -x "$HOME/.notchtodo/codex-prev.sh" ]; then
  "$HOME/.notchtodo/codex-prev.sh" "$BODY" >/dev/null 2>&1 &
fi
if [ "$EV" = "start" ]; then
  (printf '%s' "$BODY" | curl -s -m 1 -X POST -H 'Content-Type: application/json' --data-binary @- "http://127.0.0.1:${PORT}/agent/$SRC/$EV" >/dev/null 2>&1) &
else
  printf '%s' "$BODY" | curl -s -m 1 -X POST -H 'Content-Type: application/json' --data-binary @- "http://127.0.0.1:${PORT}/agent/$SRC/$EV" >/dev/null 2>&1
fi
if [ "$SRC" = "gemini" ]; then echo '{}'; fi
if [ "$SRC" = "antigravity" ]; then
  if [ "$EV" = "done" ]; then echo '{"decision":"stop"}'; else echo '{}'; fi
fi
exit 0
`;

function ensureScript() {
  fs.mkdirSync(hookDir(), { recursive: true });
  if (!fs.existsSync(hookScript()) || fs.readFileSync(hookScript(), 'utf8') !== SCRIPT) {
    fs.writeFileSync(hookScript(), SCRIPT, { mode: 0o755 });
  }
  fs.chmodSync(hookScript(), 0o755);
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
function backup(file) {
  if (!fs.existsSync(file)) return null;
  const b = `${file}.notchtodo-backup-${stamp()}`;
  fs.copyFileSync(file, b);
  return b;
}
function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.notchtodo-tmp', text);
  fs.renameSync(file + '.notchtodo-tmp', file);
}

/* ---------- JSON 型配置（Claude Code、Gemini CLI） ---------- */
const JSON_TOOLS = {
  claude: {
    dir: () => path.join(HOME(), '.claude'),
    file: () => path.join(HOME(), '.claude', 'settings.json'),
    events: { UserPromptSubmit: 'start', Stop: 'done', Notification: 'wait' }
  },
  gemini: {
    dir: () => path.join(HOME(), '.gemini'),
    file: () => path.join(HOME(), '.gemini', 'settings.json'),
    events: { BeforeAgent: 'start', AfterAgent: 'done', Notification: 'wait' }
  }
};
function readJSON(file) {
  if (!fs.existsSync(file)) return {};
  const raw = fs.readFileSync(file, 'utf8');
  if (!raw.trim()) return {};
  try { return JSON.parse(raw); } catch { throw new Error(`${file} 不是标准 JSON（可能有注释），为安全起见没有改动`); }
}
const isOurs = h => h && typeof h.command === 'string' && h.command.includes(MARK);
function stripOurs(cfg) {
  if (!cfg.hooks || typeof cfg.hooks !== 'object') return cfg;
  for (const ev of Object.keys(cfg.hooks)) {
    const arr = cfg.hooks[ev];
    if (!Array.isArray(arr)) continue;
    cfg.hooks[ev] = arr.map(g => (g && Array.isArray(g.hooks)) ? { ...g, hooks: g.hooks.filter(h => !isOurs(h)) } : g)
      .filter(g => !(g && Array.isArray(g.hooks) && g.hooks.length === 0) && !isOurs(g));
    if (!cfg.hooks[ev].length) delete cfg.hooks[ev];
  }
  if (!Object.keys(cfg.hooks).length) delete cfg.hooks;
  return cfg;
}
function jsonHooked(tool) {
  try {
    const cfg = readJSON(JSON_TOOLS[tool].file());
    return JSON.stringify(cfg.hooks || {}).includes(MARK);
  } catch { return false; }
}
function setJSONHook(tool, on) {
  const t = JSON_TOOLS[tool];
  const file = t.file();
  const cfg = stripOurs(readJSON(file));
  if (on) {
    ensureScript();
    cfg.hooks = cfg.hooks || {};
    for (const [ev, kind] of Object.entries(t.events)) {
      const cmd = `"${hookScript()}" ${tool} ${kind}`;
      const hook = tool === 'gemini' ? { name: 'notchtodo', type: 'command', command: cmd, timeout: 3000 } : { type: 'command', command: cmd, timeout: 3 };
      (cfg.hooks[ev] = Array.isArray(cfg.hooks[ev]) ? cfg.hooks[ev] : []).push({ matcher: tool === 'gemini' ? '*' : '', hooks: [hook] });
    }
  }
  const b = backup(file);
  writeAtomic(file, JSON.stringify(cfg, null, 2) + '\n');
  return b;
}

/* ---------- Codex：~/.codex/config.toml 顶层的 notify = [...] ---------- */
const codexFile = () => path.join(HOME(), '.codex', 'config.toml');
// 找到顶层（第一个 [表] 之前）的 notify 赋值，支持跨行数组
function findNotify(text) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (/^\[/.test(l)) return null;
    if (/^notify\s*=/.test(l)) {
      let j = i, buf = lines[i], depth = 0;
      const count = s => { for (const c of s.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '')) { if (c === '[') depth++; else if (c === ']') depth--; } };
      count(lines[i]);
      while (depth > 0 && j + 1 < lines.length) { j++; buf += '\n' + lines[j]; count(lines[j]); }
      return { start: i, end: j, value: buf.replace(/^\s*notify\s*=\s*/, '') };
    }
  }
  return null;
}
function tomlArray(v) {
  // 只解析由字符串组成的数组，够用：["a", "b"] / ['a']
  const out = []; const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'/g; let m;
  while ((m = re.exec(v))) out.push(m[1] !== undefined ? JSON.parse('"' + m[1] + '"') : m[2]);
  return out;
}
const shq = s => `'${String(s).replace(/'/g, `'\\''`)}'`;
function codexHooked() {
  try { const n = findNotify(fs.readFileSync(codexFile(), 'utf8')); return !!(n && n.value.replace(/\\\//g, '/').includes(MARK)); } catch { return false; }
}
function setCodexHook(on) {
  const file = codexFile();
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const n = findNotify(text);
  const lines = text.split('\n');
  if (!on && !(n && n.value.includes(MARK))) return null;   // 不是我们加的，不动
  if (n) lines.splice(n.start, n.end - n.start + 1);
  if (on) {
    ensureScript();
    // 原来已经有别的 notify（比如 TO-DO Panel、Computer Use），记下来，由我们的脚本接着调用它
    if (n && !n.value.includes(MARK)) {
      const prev = tomlArray(n.value);
      if (prev.length) fs.writeFileSync(codexPrev(), `#!/bin/sh\n# 接入刘海待办之前 Codex 原来的 notify，保持原样调用\nexec ${prev.map(shq).join(' ')} "$@"\n`, { mode: 0o755 });
    }
    lines.unshift(`notify = [${JSON.stringify(hookScript())}, "codex", "done"]`);
  } else if (fs.existsSync(codexPrev())) {
    // 移除时把原来的 notify 还回去
    const m = fs.readFileSync(codexPrev(), 'utf8').match(/^exec (.*) "\$@"$/m);
    if (m) {
      const parts = []; const re = /'((?:[^']|'\\'')*)'/g; let x;
      while ((x = re.exec(m[1]))) parts.push(x[1].replace(/'\\''/g, "'"));
      lines.unshift(`notify = [${parts.map(p => JSON.stringify(p)).join(', ')}]`);
    }
    fs.unlinkSync(codexPrev());
  }
  const b = backup(file);
  writeAtomic(file, lines.join('\n').replace(/^\n+/, ''));
  return b;
}

/* ---------- Antigravity（Google 的桌面 App，「Gemini 桌面版」其实是它）----------
   它不读 Gemini CLI 的 ~/.gemini/settings.json，读的是 ~/.gemini/config/hooks.json：
   { "<钩子名>": { "Stop": [ { type, command, timeout(秒) } ] } }，Stop 要在 stdout 回 {"decision":"stop"}。
   官方没有「等你确认」的事件，所以只有完成提醒。 */
const agyFile = () => path.join(HOME(), '.gemini', 'config', 'hooks.json');
const AGY_KEY = 'notchtodo';
const agyCmd = (ev = 'done') => `"${hookScript()}" antigravity ${ev}`;
function agyHooked() {
  try { const c = readJSON(agyFile()); return JSON.stringify(c[AGY_KEY] || {}).includes(MARK); } catch { return false; }
}
function setAgyHook(on) {
  const file = agyFile();
  const cfg = readJSON(file);
  if (!on && !cfg[AGY_KEY]) return null;
  delete cfg[AGY_KEY];
  if (on) {
    ensureScript();
    cfg[AGY_KEY] = {
      PreInvocation: [{ type: 'command', command: agyCmd('start'), timeout: 3 }],
      Stop: [{ type: 'command', command: agyCmd('done'), timeout: 5 }]
    };
  }
  const b = backup(file);
  writeAtomic(file, JSON.stringify(cfg, null, 2) + '\n');
  return b;
}
// 早先手动加过的或旧版只挂了 Stop 的钩子，自动升级为 PreInvocation + Stop 并刷新脚本
function migrateAgy() {
  try {
    const c = readJSON(agyFile()); const h = c[AGY_KEY];
    if (!h || !JSON.stringify(h).includes(MARK)) return;
    ensureScript();
    if (!JSON.stringify(h).includes(' antigravity done') || !Array.isArray(h.PreInvocation)) setAgyHook(true);
  } catch {}
}

/* ---------- 状态 ---------- */
function which(bin) {
  const dirs = (process.env.PATH || '').split(':').concat(['/opt/homebrew/bin', '/usr/local/bin', path.join(HOME(), '.local/bin'), path.join(HOME(), '.npm-global/bin'), path.join(HOME(), '.claude/local')]);
  return dirs.some(d => { try { return fs.statSync(path.join(d, bin)).isFile(); } catch { return false; } });
}
function hookStatus() {
  const present = {
    claude: fs.existsSync(JSON_TOOLS.claude.dir()) || which('claude'),
    codex: fs.existsSync(path.join(HOME(), '.codex')) || which('codex') || fs.existsSync('/Applications/Codex.app'),
    // Antigravity 也会建 ~/.gemini，所以 Gemini CLI 不能只看这个目录
    gemini: which('gemini') || fs.existsSync(path.join(HOME(), '.gemini', 'tmp')) || jsonHooked('gemini'),
    antigravity: fs.existsSync(path.join(HOME(), '.gemini', 'antigravity')) || fs.existsSync('/Applications/Antigravity.app')
  };
  migrateAgy();
  return {
    claude: { present: present.claude, hooked: jsonHooked('claude'), file: '~/.claude/settings.json' },
    codex: { present: present.codex, hooked: codexHooked(), file: '~/.codex/config.toml' },
    gemini: { present: present.gemini, hooked: jsonHooked('gemini'), file: '~/.gemini/settings.json' },
    antigravity: { present: present.antigravity, hooked: agyHooked(), file: '~/.gemini/config/hooks.json', noWait: true }
  };
}
function setHook(tool, on) {
  if (tool === 'codex') return setCodexHook(on);
  if (tool === 'antigravity') return setAgyHook(on);
  if (JSON_TOOLS[tool]) return setJSONHook(tool, on);
  throw new Error('不认识的工具');
}

/* ---------- 进程扫描 ---------- */
function run(cmd, args) {
  return new Promise(res => execFile(cmd, args, { timeout: 3000, maxBuffer: 4 * 1024 * 1024 }, (e, out) => res(e ? '' : String(out))));
}
function classify(exe, args) {
  const b = path.basename(exe);
  const blob = exe + ' ' + args;
  const where = /\/\.(vscode|cursor|windsurf|vscode-insiders)[^/]*\/extensions\/|\/JetBrains\//i.test(blob) ? 'ide'
    : (/\.app\/Contents\/|Application Support\/Claude\//.test(blob) ? 'app' : 'cli');
  if (/\/Claude\.app\/Contents\/MacOS\/Claude$/.test(exe)) return { tool: 'claude', where: 'app', main: true };
  if (/\/Codex\.app\/Contents\/MacOS\/Codex$/.test(exe)) return { tool: 'codex', where: 'app', main: true };
  if (/\/Antigravity\.app\/Contents\/MacOS\/[^/]+$/.test(exe)) return { tool: 'antigravity', where: 'app', main: true };
  if (b === 'claude') return { tool: 'claude', where };
  if (b === 'codex') return { tool: 'codex', where };
  if (b === 'gemini') return { tool: 'gemini', where };
  // 编辑器插件和 npm 全局安装的包都是 node / 编辑器 Helper 在跑，靠命令行里的包名认
  if (!/^(node|bun|deno)$/.test(b) && !/Helper|Electron/.test(b)) return null;
  if (/@anthropic-ai\/claude-code|claude-code[-\w.]*\/(cli|dist|extension)/.test(args)) return { tool: 'claude', where };
  if (/@google\/gemini-cli|gemini-cli[-\w.]*\/(dist|packages|bundle)/.test(args) || /\/bin\/gemini(\s|$)/.test(args)) return { tool: 'gemini', where };
  if (/@openai\/codex|npm[^ ]*\/codex\/bin\/codex/.test(args)) return { tool: 'codex', where };
  return null;
}
async function scan() {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return [];
  const [c, a] = await Promise.all([run('ps', ['-axww', '-o', 'pid=,ppid=,pcpu=,comm=']), run('ps', ['-axww', '-o', 'pid=,args='])]);
  const argsOf = new Map();
  a.split('\n').forEach(l => { const m = l.match(/^\s*(\d+)\s+(.*)$/); if (m) argsOf.set(m[1], m[2]); });
  const found = new Map();
  c.split('\n').forEach(l => {
    const m = l.match(/^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(.*)$/); if (!m) return;
    const [, pid, ppid, cpu, exe] = m;
    const k = classify(exe.trim(), argsOf.get(pid) || '');
    if (k) found.set(pid, { pid: +pid, ppid: +ppid, cpu: +cpu, ...k });
  });
  // 同一工具的子进程（比如 gemini 会再拉起一个自己）只留最外层
  const list = [...found.values()].filter(p => { const par = found.get(String(p.ppid)); return !(par && par.tool === p.tool && !par.main); });
  const cliPids = list.filter(p => !p.main).map(p => p.pid).slice(0, 30);
  if (cliPids.length) {
    const out = await run('lsof', ['-a', '-d', 'cwd', '-p', cliPids.join(','), '-Fpn']);
    let cur = null;
    out.split('\n').forEach(l => { if (l[0] === 'p') cur = list.find(p => p.pid === +l.slice(1)); else if (l[0] === 'n' && cur) cur.cwd = l.slice(1); });
  }
  return list.map(({ pid, cpu, tool, where, cwd, main }) => ({ pid, cpu, tool, where, cwd: cwd || '', main: !!main }));
}

/* ---------- 通知接口 ---------- */
function tailText(file, max = 256 * 1024) {
  try {
    const fd = fs.openSync(file, 'r'); const size = fs.fstatSync(fd).size; const len = Math.min(size, max);
    const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len); fs.closeSync(fd);
    return buf.toString('utf8');
  } catch { return ''; }
}
function claudeLastMessage(transcript) {
  if (typeof transcript !== 'string' || !transcript) return '';
  const lines = tailText(transcript).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    let e; try { e = JSON.parse(lines[i]); } catch { continue; }
    if (!e || e.type !== 'assistant' || e.isSidechain || e.isMeta) continue;
    const c = e.message && e.message.content;
    if (Array.isArray(c) && c.some(b => b && b.type === 'tool_use')) return '';
    const t = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b && b.type === 'text').map(b => b.text).join('\n') : '';
    if (t.trim()) return t.trim();
  }
  return '';
}
// Codex 桌面端每次新建对话时，会在后台跑一个「自动生成标题/简介」的内部 turn，
// 也会触发 notify，导致主对话才刚说几句话就提前弹「Codex 完成了」。这里识别并滤掉。
const CODEX_INTERNAL_ASK = /^\s*You are a helpful assistant\.\s+You will be presented with a user prompt,\s+and your job is to\b/i;
function isCodexInternalTurn(p) {
  const ask = Array.isArray(p['input-messages']) ? p['input-messages'].join(' ')
    : (Array.isArray(p.input_messages) ? p.input_messages.join(' ') : '');
  const msg = String(p['last-assistant-message'] || p.last_assistant_message || '').trim();
  if (CODEX_INTERNAL_ASK.test(ask)) return true;
  if (msg.startsWith('{') && msg.endsWith('}')) {
    try {
      const obj = JSON.parse(msg);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const keys = Object.keys(obj);
        if (keys.length && keys.includes('title') && keys.every(k => ['title', 'description', 'summary'].includes(k))) {
          return true;
        }
      }
    } catch {}
  }
  return false;
}
// Antigravity 的会话记录（transcript.jsonl）分析：
// 1) 主对话一定有 USER_INPUT；子代理（image-generator / research 等）只有 SYSTEM_MESSAGE，没有 USER_INPUT
// 2) 模型每次回复是一行 { type:'PLANNER_RESPONSE', content:'...', tool_calls?: [...] }
//    如果最新一条 PLANNER_RESPONSE 还带着 tool_calls，说明正在调工具，没说完
function agyInspectTranscript(transcript) {
  if (typeof transcript !== 'string' || !transcript) return { msg: '', isSubagent: false, hasToolCalls: false };
  let size = 0;
  try { size = fs.statSync(transcript).size; } catch { return { msg: '', isSubagent: false, hasToolCalls: false }; }
  const max = 512 * 1024;
  const lines = tailText(transcript, max).split('\n');
  let parsed = 0, hasUserInput = false, lastUserIdx = -1;
  const entries = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (!e || typeof e !== 'object') continue;
    parsed++;
    if (e.type === 'USER_INPUT') { hasUserInput = true; lastUserIdx = entries.length; }
    entries.push(e);
  }
  // 文件完整读进来了（没被截断）且有多条记录，但没有任何 USER_INPUT → 典型子代理会话
  const isSubagent = size <= max && parsed > 0 && !hasUserInput && entries.some(e => e.type === 'SYSTEM_MESSAGE');
  const start = lastUserIdx >= 0 ? lastUserIdx + 1 : 0;
  for (let i = entries.length - 1; i >= start; i--) {
    const e = entries[i];
    if (e.type !== 'PLANNER_RESPONSE') continue;
    if (Array.isArray(e.tool_calls) && e.tool_calls.length > 0) {
      return { msg: '', isSubagent, hasToolCalls: true };
    }
    if (typeof e.content === 'string' && e.content.trim()) {
      return { msg: e.content.trim(), isSubagent, hasToolCalls: false };
    }
  }
  return { msg: '', isSubagent, hasToolCalls: false };
}
// Antigravity 的 Stop 只代表「这一轮说完了」，不一定真做完：
//   「正在渲染，约 1 分钟后发给你」= 还在干 → 归成 start（不弹提醒，列表显示工作中）
//   以问句结尾 / 在问你要不要确认 → 归成 wait（等你确认）
//   其余才是 done。
const AGY_WAIT = /(要不要|是否要|是否继续|需要你(确认|同意|允许)|请确认|确认一下|可以吗|行吗|你看行|等你(确认|回复|同意)|你确认后|你同意)/;
const AGY_WORK = /(正在(渲染|生成|导出|处理|运行|执行|编译|构建|上传|下载|安装|分析|检查)|渲染中|生成中|处理中|导出中|稍等|稍候|马上|即将|几分钟|分钟后|完成后(会|就|发|告诉|通知))/;
function agyKind(msg) {
  const t = String(msg || '').replace(/[*_`]/g, '').trim();
  if (!t) return 'done';
  const tail = t.slice(-40);
  if (/[?？]\s*$/.test(tail) || AGY_WAIT.test(t)) return 'wait';
  if (AGY_WORK.test(t)) return 'start';
  return 'done';
}
const firstLine = s => String(s || '').replace(/[#*`>]/g, '').split('\n').map(x => x.trim()).filter(Boolean)[0] || '';
const KNOWN_TOOLS = ['claude', 'codex', 'gemini', 'antigravity'];
function normalize(tool, ev, p) {
  tool = String(tool || '').toLowerCase();
  if (!/^[a-z0-9._-]{1,24}$/.test(tool)) return null;
  p = p && typeof p === 'object' && !Array.isArray(p) ? p : {};
  const out = { tool, ev, at: Date.now(), session: '', cwd: '', title: '' };
  if (tool === 'codex') {
    if (p.type && p.type !== 'agent-turn-complete') return null;    // 只认整轮结束事件
    if (isCodexInternalTurn(p)) return null;                        // 滤掉后台自动生成标题等内部 turn
    out.session = String(p['thread-id'] || p.thread_id || p['turn-id'] || '');
    out.cwd = String(p.cwd || '');
    out.title = firstLine(p['last-assistant-message'] || p.last_assistant_message);
    const ask = Array.isArray(p['input-messages']) ? p['input-messages'].join(' ')
      : (Array.isArray(p.input_messages) ? p.input_messages.join(' ') : '');
    out.ask = firstLine(ask);
  } else {
    out.session = String(p.session_id || '');
    out.cwd = String(p.cwd || '');
    if (tool === 'claude') {
      if (p.agent_id) return null;                                  // 子代理结束不提醒
      if (ev === 'wait' && (p.notification_type === 'idle_prompt' || p.notification_type === 'auth_success')) return null; // 闲置 60 秒或登录成功不弹确认
      if (ev === 'start') out.ask = firstLine(p.prompt);
      if (ev === 'done') out.title = firstLine(p.last_assistant_message || claudeLastMessage(p.transcript_path));
      if (ev === 'wait') out.title = firstLine(p.message);
    } else if (tool === 'antigravity') {
      out.session = String(p.conversationId || '');
      out.cwd = String(p.cwd || (Array.isArray(p.workspacePaths) && p.workspacePaths[0]) || '');
      out.ask = firstLine(p.lastUserInput);
      if (ev === 'start') {
        if (!out.ask) return null;                                  // 子代理 PreInvocation 不记录
        out.title = '';
      } else {
        if (p.terminationReason === 'USER_CANCELED' || p.terminationReason === 'INJECTED_RESPONSE') return null; // 用户手动取消 / 注入中间步不提醒
        if (p.terminationReason === 'ERROR') {
          out.title = '出错停下了' + (p.error ? '：' + firstLine(p.error) : '');
        } else {
          // protojson 默认省略值为 false 的布尔字段，所以后台还有任务在跑时 fullyIdle 可能是 false 或 undefined
          if (p.fullyIdle !== true) return null;                    // 后台还有任务 / 子代理在跑，等真正完全闲下来
          if (!out.ask) return null;                                // 子代理（如 image-generator）没有 lastUserInput，不提醒
          const info = agyInspectTranscript(p.transcriptPath || p.transcript_path);
          if (info.isSubagent) return null;                         // transcript 里没有 USER_INPUT，确认为子代理
          if (info.hasToolCalls) { out.ev = 'start'; out.title = ''; } // 最后一步仍在调工具，归为工作中
          else if (ev === 'done' && info.msg) {
            out.ev = agyKind(info.msg);                             // 按它最后说的话判断是真做完、在干、还是等你回话
            out.title = firstLine(info.msg);
          } else {
            out.title = out.ask;
          }
        }
      }
    } else if (tool === 'gemini') {
      if (ev === 'start') out.ask = firstLine(p.prompt);
      if (ev === 'done') out.title = firstLine(p.prompt_response);
      if (ev === 'wait') out.title = firstLine(p.message);
    } else {
      // 别的工具走通用字段：title > last_assistant_message > prompt_response > message > prompt
      if (ev === 'start') out.ask = firstLine(p.prompt || p.message);
      out.title = firstLine(p.title || p.last_assistant_message || p.prompt_response || p.message || p.summary);
    }
  }
  out.title = out.title.slice(0, 120);
  if (out.ask) out.ask = out.ask.slice(0, 120);
  return out;
}
// 静默确认窗口：收到 done 后短暂等待（默认 1.5s），若期间同一会话又开始运转（收到 start），
// 说明刚才只是阶段性停顿而非真正结束，直接取消提醒，等全部回复完再弹。
function createEventSettler(onEvent, doneDelayMs = 1500) {
  const pending = new Map();
  const keyOf = e => `${e.tool}|${e.session || e.cwd || ''}`;
  const cancel = k => { const t = pending.get(k); if (t) { clearTimeout(t); pending.delete(k); } };
  const push = e => {
    if (!e) return;
    const k = keyOf(e);
    if (e.ev === 'start') {
      cancel(k);
      onEvent(e);
      return;
    }
    if (e.ev === 'done' && doneDelayMs > 0 && e.session !== 'test') {
      cancel(k);
      pending.set(k, setTimeout(() => { pending.delete(k); onEvent(e); }, doneDelayMs));
      return;
    }
    cancel(k);
    onEvent(e);
  };
  const clearAll = () => { for (const t of pending.values()) clearTimeout(t); pending.clear(); };
  return { push, clearAll };
}
function startServer(onEvent, opts = {}) {
  const doneDelayMs = typeof opts.doneDelayMs === 'number' ? opts.doneDelayMs : 1500;
  const settler = createEventSettler(onEvent, doneDelayMs);
  const server = http.createServer((req, res) => {
    const m = req.method === 'POST' && req.url.match(/^\/agent\/([A-Za-z0-9._-]{1,24})\/(start|done|wait)$/);
    if (!m) { res.writeHead(404); res.end(); return; }
    let size = 0; const chunks = [];
    req.on('data', d => { size += d.length; if (size > 512 * 1024) { req.destroy(); return; } chunks.push(d); });
    req.on('end', () => {
      res.writeHead(204); res.end();
      let p = {}; try { p = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
      // 记录文件是异步写的，稍等一下再读 Claude / Antigravity 的最后一句
      const delay = (m[1] === 'claude' || m[1] === 'antigravity') && m[2] === 'done' ? 150 : 0;
      setTimeout(() => { const e = normalize(m[1], m[2], p); if (e) settler.push(e); }, delay);
    });
  });
  server.on('close', () => settler.clearAll());
  const state = { ok: false, error: '' };
  server.on('error', e => { state.ok = false; state.error = e.code === 'EADDRINUSE' ? `端口 ${PORT} 被占用` : e.message; });
  server.listen(PORT, '127.0.0.1', () => { state.ok = true; state.error = ''; });
  return { server, state };
}

module.exports = { PORT, KNOWN_TOOLS, SCRIPT, startServer, createEventSettler, hookStatus, setHook, scan, normalize, classify, findNotify, tomlArray, stripOurs, _paths: { hookScript, codexFile, codexPrev, agyFile } };
