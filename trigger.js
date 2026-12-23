// 刘海浮窗的交互。平时点一下展开面板；提醒态点一下切回那个 AI 工具的窗口。
// 鼠标停在卡片上时通知主进程暂停倒计时，走了再接着算。
const body = document.body;
const card = document.getElementById('card');
const nm = card.querySelector('.nm');
const st = card.querySelector('.st');
const dt = card.querySelector('.dt');
const q = document.getElementById('q');
const island = document.getElementById('island');
let shown = false, hideTimer = null;

function applyGeo(g) {
  if (!g) return;
  if (typeof g.nw === 'number') body.style.setProperty('--nw', Math.max(0, g.nw - 2) + 'px');
  if (typeof g.mb === 'number') body.style.setProperty('--mb', Math.max(0, g.mb - 1) + 'px');
  if (typeof g.native === 'boolean') body.classList.toggle('native', g.native);
}
window.notchTrigger?.onGeometry?.(applyGeo);

document.getElementById('hit').addEventListener('click', () => {
  if (shown) window.notchTrigger?.alertClick();
  else window.notchTrigger?.open();
});
card.addEventListener('click', () => { if (shown) window.notchTrigger?.alertClick(); });
card.addEventListener('pointerenter', () => window.notchTrigger?.alertHover(true));
card.addEventListener('pointerleave', () => window.notchTrigger?.alertHover(false));

// 主进程发来的提醒：{name,color,kind,status,detail,where,queue,nw,mb,body,native}；null 表示收回
window.notchTrigger?.onAlert?.(a => {
  clearTimeout(hideTimer); hideTimer = null;
  if (!a) { hide(); return; }
  applyGeo(a);
  body.style.setProperty('--body', (a.body || 64) + 'px');
  body.style.setProperty('--c', a.color);
  body.style.setProperty('--sc', a.kind === 'wait' ? '#FFCB45' : '#7EE08A');
  body.classList.toggle('wait', a.kind === 'wait');
  nm.textContent = a.name;
  st.textContent = a.status || '';
  const meta = [a.where ? a.where : '', a.detail || ''].filter(Boolean);
  dt.innerHTML = '';
  if (meta.length) {
    const w = document.createElement('b');
    w.textContent = meta[0];
    dt.append(w);
    if (meta[1]) dt.append(document.createTextNode(' · ' + meta[1]));
  }
  q.hidden = !(a.queue > 0);
  if (a.queue > 0) q.textContent = '+' + a.queue;

  if (shown) return;                       // 已经在显示，只更新内容
  shown = true;
  // 先让黑块在无过渡下就位（刘海尺寸），下一帧再开 anim + grow，避免 setBounds 缩放闪黑影
  body.classList.add('no-anim', 'active');
  body.classList.remove('anim', 'grow', 'shown');
  void body.offsetWidth;
  requestAnimationFrame(() => {
    body.classList.remove('no-anim');
    body.classList.add('anim');
    requestAnimationFrame(() => {
      body.classList.add('grow', 'shown');
    });
  });
});

function hide() {
  if (!shown) {
    body.classList.remove('anim', 'active', 'grow', 'shown');
    return;
  }
  shown = false;
  body.classList.add('anim');
  body.classList.remove('grow', 'shown');
  window.notchTrigger?.alertHover(false);
  // 200ms 缩回动画结束后立刻去掉 anim/active，保证主进程 setBounds 时窗口处于全透明无过渡态
  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (!shown) body.classList.remove('anim', 'active');
  }, 215);
}
