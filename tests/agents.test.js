const {test} = require('node:test');
const assert = require('node:assert/strict');
const {findNotify, tomlArray, stripOurs, normalize, classify, createEventSettler} = require('../agents');

test('finds top-level notify and ignores tables', () => {
  const t = 'model = "gpt-5"\nnotify = ["node", "/a/b.js"]\n\n[mcp_servers.x]\ncommand = "foo"\n';
  const n = findNotify(t);
  assert.equal(n.start, 1);
  assert.equal(n.value.trim(), '["node", "/a/b.js"]');
  assert.equal(findNotify('[mcp_servers.x]\nnotify = ["x"]\n'), null);
});
test('reads multi-line notify arrays', () => {
  const t = 'notify = [\n  "node",\n  "/a/b.js"\n]\n[table]\nk = 1\n';
  const n = findNotify(t);
  assert.equal(n.end, 3);
  assert.deepEqual(tomlArray(n.value), ['node', '/a/b.js']);
});
test('toml array handles single quotes and escapes', () => {
  assert.deepEqual(tomlArray(`['a b', "c\\"d", 'e\\'f']`).length, 3);
});
test('strips only our hooks, keeps other ones and other settings', () => {
  const cfg = {
    model: 'opus',
    hooks: {
      Stop: [
        {matcher: '', hooks: [{type: 'command', command: 'echo mine'}]},
        {matcher: '', hooks: [{type: 'command', command: '/x/.notchtodo/agent-notify.sh claude done'}]}
      ],
      PreToolUse: [{matcher: 'Bash', hooks: [{type: 'command', command: '/x/.notchtodo/agent-notify.sh claude start'}]}]
    }
  };
  stripOurs(cfg);
  assert.equal(cfg.hooks.Stop.length, 1);
  assert.equal(cfg.hooks.Stop[0].hooks[0].command, 'echo mine');
  assert.equal(cfg.hooks.PreToolUse, undefined);
  assert.equal(cfg.model, 'opus');
});
test('normalizes Claude events, drops subagents and idle pings', () => {
  const done = normalize('claude', 'done', {session_id: 's', cwd: '/p/q', last_assistant_message: '## 完成\n第二行'});
  assert.equal(done.title, '完成');
  assert.equal(done.tool, 'claude');
  assert.equal(normalize('claude', 'done', {agent_id: 'a1'}), null);
  assert.equal(normalize('claude', 'wait', {notification_type: 'idle_prompt'}), null);
  const wait = normalize('claude', 'wait', {message: 'Claude 需要你允许 Bash'});
  assert.equal(wait.ev, 'wait');
  assert.equal(wait.title, 'Claude 需要你允许 Bash');
});
test('normalizes Codex and Gemini payloads', () => {
  const c = normalize('codex', 'done', {'thread-id': 't1', cwd: '/Users/x/项目', 'last-assistant-message': '全部测试通过'});
  assert.equal(c.session, 't1');
  assert.equal(c.title, '全部测试通过');
  const g = normalize('gemini', 'done', {session_id: 'g', prompt_response: '写完了 README'});
  assert.equal(g.title, '写完了 README');
});
test('accepts other tools with generic fields', () => {
  const a = normalize('Aider', 'done', {title: '改完了三个测试', cwd: '/p/q'});
  assert.equal(a.tool, 'aider');
  assert.equal(a.title, '改完了三个测试');
  const b = normalize('cursor', 'done', {last_assistant_message: '收工\n下一行'});
  assert.equal(b.title, '收工');
  const c = normalize('my-tool.v2', 'wait', {message: '要不要继续？'});
  assert.equal(c.ev, 'wait');
  assert.equal(c.title, '要不要继续？');
  assert.equal(normalize('bad name!', 'done', {}), null);
  assert.equal(normalize('x'.repeat(40), 'done', {}), null);
});
test('classifies processes from command lines', () => {
  assert.deepEqual(classify('/usr/local/bin/claude', 'claude'), {tool: 'claude', where: 'cli'});
  assert.equal(classify('/opt/homebrew/bin/node', 'node /opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/cli.js').tool, 'claude');
  assert.equal(classify('/opt/homebrew/bin/node', 'node /opt/homebrew/lib/node_modules/@google/gemini-cli/dist/index.js').tool, 'gemini');
  assert.equal(classify('/Applications/Codex.app/Contents/MacOS/Codex', '').where, 'app');
  assert.deepEqual(classify('/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)', '/Users/x/.vscode/extensions/anthropic.claude-code-2.0.0/dist/extension.js').tool, 'claude');
  assert.equal(classify('/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin)', '/Users/x/.vscode/extensions/anthropic.claude-code-2.0.0/dist/extension.js').where, 'ide');
  assert.equal(classify('/usr/bin/python3', 'python3 app.py'), null);
});
test('normalizes Antigravity Stop payloads, skips cancel and background work', () => {
  const e = normalize('antigravity', 'done', {conversationId: 'c1', workspacePaths: ['/w/p'], lastUserInput: '修登录页\n细节', terminationReason: 'NO_TOOL_CALL', fullyIdle: true});
  assert.equal(e.session, 'c1'); assert.equal(e.cwd, '/w/p'); assert.equal(e.title, '修登录页');
  assert.equal(normalize('antigravity', 'done', {terminationReason: 'USER_CANCELED', fullyIdle: true}), null);
  assert.equal(normalize('antigravity', 'done', {terminationReason: 'NO_TOOL_CALL', fullyIdle: false}), null);
  assert.match(normalize('antigravity', 'done', {terminationReason: 'ERROR', error: 'quota', fullyIdle: true}).title, /出错/);
  assert.deepEqual(classify('/Applications/Antigravity.app/Contents/MacOS/Electron', ''), {tool: 'antigravity', where: 'app', main: true});
});
test('Antigravity hook: writes its own key, keeps other hooks, migrates the old hand-made one, removes cleanly', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const H = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-')); const old = process.env.HOME; process.env.HOME = H;
  try {
    const a = require('../agents');
    const f = path.join(H, '.gemini', 'config', 'hooks.json');
    fs.mkdirSync(path.dirname(f), {recursive: true}); fs.mkdirSync(path.join(H, '.gemini', 'antigravity'));
    fs.writeFileSync(f, JSON.stringify({other: {Stop: [{command: 'echo hi'}]}, notchtodo: {Stop: [{command: `${H}/.notchtodo/agent-notify.sh gemini done; echo x`}]}}));
    const st = a.hookStatus();
    assert.equal(st.antigravity.present, true); assert.equal(st.antigravity.hooked, true);
    assert.equal(st.gemini.present, false, 'Antigravity 的 ~/.gemini 不算 Gemini CLI');
    let c = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.match(c.notchtodo.Stop[0].command, / antigravity done$/); assert.ok(c.other);
    a.setHook('antigravity', false);
    c = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.equal(c.notchtodo, undefined); assert.ok(c.other); assert.equal(a.hookStatus().antigravity.hooked, false);
    assert.match(fs.readFileSync(path.join(H, '.notchtodo', 'agent-notify.sh'), 'utf8'), /"decision":"stop"/);
  } finally { process.env.HOME = old; }
});
test('Antigravity Stop text decides done / still working / waiting for user', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-kind-'));
  const mk = (content) => { const f = path.join(dir, Math.random().toString(36).slice(2) + '.jsonl'); fs.writeFileSync(f, JSON.stringify({type: 'USER_INPUT', content: '做个视频'}) + '\n' + JSON.stringify({type: 'PLANNER_RESPONSE', content}) + '\n'); return f; };
  const ev = c => normalize('antigravity', 'done', {conversationId: 'c', transcriptPath: mk(c), terminationReason: 'NO_TOOL_CALL', fullyIdle: true, lastUserInput: '做个视频'}).ev;
  assert.equal(ev('正在渲染 out/v9.mp4，约 1 分钟完成后发给你。'), 'start');
  assert.equal(ev('最终成片已经渲染完成并抽帧核验无误，可直接发布。'), 'done');
  assert.equal(ev('改好了，需要你确认一下是否可以开始渲染'), 'wait');
  assert.equal(ev('你看这样可以吗？'), 'wait');
});
test('drops Codex internal title-generation turns and non-complete types', () => {
  assert.equal(normalize('codex', 'done', {
    type: 'agent-turn-complete',
    'thread-id': 't1',
    cwd: '/p',
    'input-messages': ['You are a helpful assistant. You will be presented with a user prompt, and your job is to provide a short title for a task'],
    'last-assistant-message': '{"description":"配置 Codex 与 Shimmer","title":"打通 Codex 与 Shimmer"}'
  }), null);
  assert.equal(normalize('codex', 'done', {
    'thread-id': 't2',
    'last-assistant-message': '{"title":"发布链接","description":"制作访问链接"}'
  }), null);
  assert.equal(normalize('codex', 'done', {
    type: 'agent-turn-started',
    'thread-id': 't3',
    'last-assistant-message': '我先查一下'
  }), null);
  const ok = normalize('codex', 'done', {
    type: 'agent-turn-complete',
    'thread-id': 't4',
    cwd: '/p',
    'input-messages': ['帮我修一下提醒'],
    'last-assistant-message': '已经改好并通过测试。'
  });
  assert.equal(ok.ev, 'done');
  assert.equal(ok.title, '已经改好并通过测试。');
});
test('drops Antigravity omitted fullyIdle, subagent Stop, and in-flight tool_calls', () => {
  const fs = require('fs'), os = require('os'), path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-sub-'));
  // protojson omits fullyIdle when false -> undefined must be dropped
  assert.equal(normalize('antigravity', 'done', {conversationId: 'c1', lastUserInput: '帮我查一下', terminationReason: 'NO_TOOL_CALL'}), null);
  // subagent has empty lastUserInput -> dropped
  assert.equal(normalize('antigravity', 'done', {conversationId: 'sub1', lastUserInput: '', terminationReason: 'NO_TOOL_CALL', fullyIdle: true}), null);
  // subagent transcript without USER_INPUT -> dropped even if lastUserInput were set
  const subFile = path.join(dir, 'sub.jsonl');
  fs.writeFileSync(subFile, JSON.stringify({type: 'SYSTEM_MESSAGE', content: 'sys'}) + '\n' + JSON.stringify({type: 'PLANNER_RESPONSE', content: 'Image generated'}) + '\n');
  assert.equal(normalize('antigravity', 'done', {conversationId: 'sub2', lastUserInput: 'x', transcriptPath: subFile, terminationReason: 'NO_TOOL_CALL', fullyIdle: true}), null);
  // latest PLANNER_RESPONSE with tool_calls -> still working (start), not done
  const toolFile = path.join(dir, 'tool.jsonl');
  fs.writeFileSync(toolFile, JSON.stringify({type: 'USER_INPUT', content: '修 bug'}) + '\n' + JSON.stringify({type: 'PLANNER_RESPONSE', content: '我先查一下', tool_calls: [{name: 'read_file'}]}) + '\n');
  assert.equal(normalize('antigravity', 'done', {conversationId: 'c2', lastUserInput: '修 bug', transcriptPath: toolFile, terminationReason: 'NO_TOOL_CALL', fullyIdle: true}).ev, 'start');
});
test('event settler cancels premature done when start arrives within settle window', async () => {
  const got = [];
  const settler = createEventSettler(e => got.push(e), 40);
  settler.push({tool: 'antigravity', session: 's1', ev: 'done', title: '先说几句'});
  await new Promise(r => setTimeout(r, 15));
  settler.push({tool: 'antigravity', session: 's1', ev: 'start', title: ''});
  await new Promise(r => setTimeout(r, 50));
  assert.deepEqual(got.map(e => e.ev), ['start']);
  settler.push({tool: 'antigravity', session: 's1', ev: 'done', title: '全部回复完了'});
  await new Promise(r => setTimeout(r, 60));
  assert.deepEqual(got.map(e => e.ev), ['start', 'done']);
  assert.equal(got[1].title, '全部回复完了');
  settler.clearAll();
});
