const { execFile } = require('child_process');

// Browser/no-notch fallback matches the current Mac's measured logical width.
const FALLBACK = { width: 185, height: 32, offset: 0, native: false };
const SCREEN_QUERY = `ObjC.import('AppKit');
var screens=$.NSScreen.screens,out=[];
for(var i=0;i<screens.count;i++){
  var s=screens.objectAtIndex(i);
  out.push({id:ObjC.unwrap(s.deviceDescription.objectForKey('NSScreenNumber')),
    frame:s.frame,left:s.auxiliaryTopLeftArea,right:s.auxiliaryTopRightArea,insets:s.safeAreaInsets});
}
JSON.stringify(out);`;

function geometryFor(screens, displayId) {
  const s = screens.find(s => String(s.id) === String(displayId));
  if (!s || !(s.insets?.top > 0)) return { ...FALLBACK };
  const leftEdge = s.left.origin.x + s.left.size.width;
  const rightEdge = s.right.origin.x;
  const width = rightEdge - leftEdge;
  const height = s.insets.top;
  if (!(width > 0 && width < s.frame.size.width && height >= 20 && height <= 100)) return { ...FALLBACK };
  return { width, height, offset: (leftEdge + rightEdge) / 2 - (s.frame.origin.x + s.frame.size.width / 2), native: true };
}

function readGeometry(displayId) {
  if (process.platform !== 'darwin') return Promise.resolve({ ...FALLBACK });
  return new Promise(resolve => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCREEN_QUERY], { timeout: 3000, maxBuffer: 32768 }, (error, stdout) => {
      try { resolve(error ? { ...FALLBACK } : geometryFor(JSON.parse(stdout), displayId)); }
      catch { resolve({ ...FALLBACK }); }
    });
  });
}

function triggerBounds(display, geometry, menuHeight = 32) {
  const width = Math.min(display.bounds.width, Math.round(geometry.width));
  return {
    x: Math.round(display.bounds.x + (display.bounds.width - width) / 2 + geometry.offset),
    y: display.bounds.y,
    width, height: Math.round(geometry.native ? geometry.height : menuHeight)
  };
}

// The panel window can only sit on whole points, but an odd notch width can put the
// notch centre on a half point. Return the residual so the page can draw its black
// notch on exactly the same pixels as the trigger window.
function panelLayout(display, geometry, menuHeight, winW) {
  const t = triggerBounds(display, geometry, menuHeight);
  const centre = t.x + t.width / 2;
  const x = Math.round(centre - winW / 2);
  return { x, dx: centre - (x + winW / 2), width: t.width, height: t.height };
}

function nearNotch(point, display, bounds) {
  return point.x >= bounds.x && point.x < bounds.x + bounds.width &&
    point.y >= display.bounds.y && point.y < bounds.y + bounds.height;
}

// 提醒态：窗口横向固定 380（窄屏再收），高度 = 菜单栏 + 卡片 64；刘海始终在这块的正中。
// 参考 TO-DO Panel 的灵动岛：横向不变宽，只往下长。
const ALERT_WIDTH = 380;
const ALERT_BODY = 64;
const ALERT_MIN_WIDTH = 280;
const ALERT_SCREEN_MARGIN = 12;

function alertBounds(display, geometry, menuHeight = 32) {
  const base = triggerBounds(display, geometry, menuHeight);
  const width = Math.min(ALERT_WIDTH, Math.max(ALERT_MIN_WIDTH, display.bounds.width - ALERT_SCREEN_MARGIN * 2));
  const centre = base.x + base.width / 2;
  return {
    x: Math.round(centre - width / 2),
    y: base.y,
    width: Math.round(width),
    height: Math.round(base.height + ALERT_BODY),
    notchWidth: base.width
  };
}

module.exports = { FALLBACK, ALERT_WIDTH, ALERT_BODY, geometryFor, readGeometry, triggerBounds, alertBounds, panelLayout, nearNotch };
