import koffi from "koffi";
import { execFileSync } from "node:child_process";
import { dockContentHeight, shiftLeftOfOccupants } from "./snap.mjs";

const user32 = koffi.load("user32.dll");

const RECT = koffi.struct("RECT", {
  left: "long",
  top: "long",
  right: "long",
  bottom: "long",
});

const POINT = koffi.struct("POINT", {
  x: "long",
  y: "long",
});

// Use uintptr for HWND so Electron's native handle BigInt works with koffi.
const FindWindowW = user32.func("FindWindowW", "uintptr", ["str16", "str16"]);
const FindWindowExW = user32.func("FindWindowExW", "uintptr", ["uintptr", "uintptr", "str16", "str16"]);
const GetWindowRect = user32.func("GetWindowRect", "bool", ["uintptr", koffi.out(koffi.pointer(RECT))]);
const SetWindowLongPtrW = user32.func("SetWindowLongPtrW", "intptr", ["uintptr", "int", "intptr"]);
const GetWindowLongPtrW = user32.func("GetWindowLongPtrW", "intptr", ["uintptr", "int"]);
const SetWindowPos = user32.func("SetWindowPos", "bool", [
  "uintptr",
  "intptr",
  "int",
  "int",
  "int",
  "int",
  "uint",
]);
const IsWindow = user32.func("IsWindow", "bool", ["uintptr"]);
const GetCursorPos = user32.func("GetCursorPos", "bool", [koffi.out(koffi.pointer(POINT))]);
const GetAsyncKeyState = user32.func("GetAsyncKeyState", "int16", ["int"]);
const GetDpiForWindow = user32.func("GetDpiForWindow", "uint", ["uintptr"]);
const IsWindowVisible = user32.func("bool __stdcall IsWindowVisible(uintptr hwnd)");
const GetWindowTextW = user32.func("int __stdcall GetWindowTextW(uintptr hwnd, _Out_ uint16 *buf, int max)");
const GetClassNameW = user32.func("int __stdcall GetClassNameW(uintptr hwnd, _Out_ uint16 *buf, int max)");
const GetWindowThreadProcessId = user32.func("uint32 __stdcall GetWindowThreadProcessId(uintptr hwnd, _Out_ uint32 *pid)");
const EnumWindowsProc = koffi.proto("bool __stdcall EnumWindowsProc(uintptr hwnd, intptr lParam)");
const EnumWindows = user32.func("bool __stdcall EnumWindows(EnumWindowsProc *proc, intptr lParam)");

const kernel32 = koffi.load("kernel32.dll");
const OpenProcess = kernel32.func("uintptr __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)");
const QueryFullProcessImageNameW = kernel32.func(
  "bool __stdcall QueryFullProcessImageNameW(uintptr proc, uint32 flags, _Out_ uint16 *buf, _Inout_ uint32 *size)"
);
const CloseHandle = kernel32.func("bool __stdcall CloseHandle(uintptr h)");

const GWL_EXSTYLE = -20;
const GWLP_HWNDPARENT = -8;
const WS_EX_TOPMOST = 0x00000008;
const WS_EX_TOOLWINDOW = 0x00000080;
const WS_EX_NOACTIVATE = 0x08000000;
const WS_EX_LAYERED = 0x00080000;
const HWND_TOPMOST = -1;
const SWP_NOACTIVATE = 0x0010;
const SWP_SHOWWINDOW = 0x0040;
const SWP_NOSIZE = 0x0001;
const SWP_NOMOVE = 0x0002;
const VK_LBUTTON = 0x01;

export function hwndFromBuffer(buf) {
  if (!Buffer.isBuffer(buf)) return 0n;
  if (buf.length >= 8) return buf.readBigUInt64LE(0);
  if (buf.length >= 4) return BigInt(buf.readUInt32LE(0));
  return 0n;
}

function utf16(buf, n) {
  let s = "";
  for (let i = 0; i < n; i++) {
    if (!buf[i]) break;
    s += String.fromCharCode(buf[i]);
  }
  return s;
}

function findTrayNotify() {
  const shell = FindWindowW("Shell_TrayWnd", null);
  if (!shell) return { shell: 0n, notify: 0n, clock: 0n };
  const notify = FindWindowExW(shell, 0n, "TrayNotifyWnd", null);
  let clock = 0n;
  if (notify) clock = FindWindowExW(notify, 0n, "TrayClockWClass", null) || 0n;
  return { shell, notify: notify || 0n, clock };
}

function rectOf(hwnd) {
  if (!hwnd) return null;
  const rect = {};
  if (!GetWindowRect(hwnd, rect)) return null;
  return rect;
}

function applyToolWindowStyle(hwnd, shell) {
  if (shell) SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, shell);
  let ex = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
  ex |= WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_LAYERED;
  SetWindowLongPtrW(hwnd, GWL_EXSTYLE, BigInt(ex));
}

function dpiScaleFor(hwnd) {
  try {
    const dpi = Number(GetDpiForWindow(hwnd) || 96);
    return dpi > 0 ? dpi / 96 : 1;
  } catch {
    return 1;
  }
}

function physicalToDipRect(rect, scale) {
  return {
    left: rect.left / scale,
    top: rect.top / scale,
    right: rect.right / scale,
    bottom: rect.bottom / scale,
  };
}

export function listTaskbarOccupants(shellHwnd, shellPhy, scale, excludeHwnd = 0n) {
  const occupants = [];
  const shellWidth = shellPhy.right - shellPhy.left;
  // Soda sits a few px taller than the taskbar; allow a small vertical slack.
  const bandTop = shellPhy.top - 8;
  const bandBottom = shellPhy.bottom + 4;
  const cb = koffi.register((hwnd) => {
    if (!hwnd || hwnd === shellHwnd) return true;
    if (excludeHwnd && hwnd === excludeHwnd) return true;
    if (!IsWindowVisible(hwnd)) return true;
    const rect = rectOf(hwnd);
    if (!rect) return true;
    const w = rect.right - rect.left;
    const h = rect.bottom - rect.top;
    if (w < 40 || h < 20 || h > 120) return true;
    if (w >= shellWidth - 4) return true;
    if (rect.bottom <= bandTop || rect.top >= bandBottom) return true;
    if (rect.right <= shellPhy.left + 2 || rect.left >= shellPhy.right - 2) return true;
    const overlapTop = Math.max(rect.top, shellPhy.top - 8);
    const overlapBottom = Math.min(rect.bottom, shellPhy.bottom + 4);
    if (overlapBottom - overlapTop < 8) return true;
    const classBuf = new Uint16Array(256);
    const titleBuf = new Uint16Array(256);
    const cls = utf16(classBuf, GetClassNameW(hwnd, classBuf, 256));
    const title = utf16(titleBuf, GetWindowTextW(hwnd, titleBuf, 256));
    if (
      cls === "Shell_TrayWnd" ||
      cls === "Shell_SecondaryTrayWnd" ||
      cls === "Progman" ||
      cls === "WorkerW" ||
      cls === "NotifyIconOverflowWindow" ||
      title === "t3-taskbar-quota"
    ) {
      return true;
    }
    // Skip tiny tray-adjacent system chrome that is not a docked widget.
    if (cls === "TrayNotifyWnd" || cls === "TrayClockWClass" || cls === "TrayShowDesktopButtonWClass") return true;
    occupants.push({
      x: rect.left / scale,
      y: rect.top / scale,
      width: w / scale,
      height: h / scale,
    });
    return true;
  }, koffi.pointer(EnumWindowsProc));
  try {
    EnumWindows(cb, 0);
  } finally {
    koffi.unregister(cb);
  }
  return occupants;
}

/** Compute dock rect left of tray icons. Returns DIP units for Electron setBounds. */
export function computeDockRect(browserWindow, { height, gap = 8, rightPadding = 6, width: wantedWidth } = {}) {
  const { shell, notify } = findTrayNotify();
  if (!shell || !IsWindow(shell)) return { ok: false, reason: "no-tray" };

  const shellPhy = rectOf(shell);
  const trayPhy = rectOf(notify) || shellPhy;
  if (!shellPhy || !trayPhy) return { ok: false, reason: "no-rect" };

  const scale = dpiScaleFor(shell);
  const shellRect = physicalToDipRect(shellPhy, scale);
  const trayRect = physicalToDipRect(trayPhy, scale);

  // Use the measured content width. The window is not resizable, so its current
  // bounds can lag behind the content and leave a blank strip on the right.
  const width = Math.max(
    120,
    Number.isFinite(wantedWidth) && wantedWidth > 0
      ? wantedWidth
      : browserWindow?.getBounds?.().width || 320
  );

  const trayH = shellRect.bottom - shellRect.top;
  const padded = dockContentHeight(trayH);
  // Prefer the padded taskbar fit; an explicit height may only shrink further.
  const h = Math.max(
    24,
    Math.min(padded, Number.isFinite(height) && height > 0 ? height : padded)
  );

  let x = Math.round(trayRect.left - gap - width - rightPadding);
  let y = Math.round(shellRect.top + (trayH - h) / 2);
  y = Math.max(shellRect.top + 1, Math.min(y, shellRect.bottom - h - 1));

  let excludeHwnd = 0n;
  try {
    if (browserWindow?.getNativeWindowHandle) {
      excludeHwnd = hwndFromBuffer(browserWindow.getNativeWindowHandle());
    }
  } catch {
    excludeHwnd = 0n;
  }
  const occupants = listTaskbarOccupants(shell, shellPhy, scale, excludeHwnd);
  const shifted = shiftLeftOfOccupants({ x, y, width, height: h }, occupants, gap);
  x = shifted.x;

  return {
    ok: true,
    x,
    y,
    width,
    height: h,
    scale,
    shellTop: shellRect.top,
    shellBottom: shellRect.bottom,
    trayLeft: trayRect.left,
    taskbar: {
      x: shellRect.left,
      y: shellRect.top,
      width: shellRect.right - shellRect.left,
      height: trayH,
    },
  };
}

export function dockToTaskbar(browserWindow, { height, gap = 8, rightPadding = 6, width } = {}) {
  const hwnd = hwndFromBuffer(browserWindow.getNativeWindowHandle());
  if (!hwnd) return { ok: false, reason: "no-hwnd" };

  const { shell } = findTrayNotify();
  if (!shell || !IsWindow(shell)) return { ok: false, reason: "no-tray" };

  applyToolWindowStyle(hwnd, shell);

  const docked = computeDockRect(browserWindow, { height, gap, rightPadding, width });
  if (!docked.ok) return docked;

  const scale = docked.scale || dpiScaleFor(shell);
  SetWindowPos(
    hwnd,
    HWND_TOPMOST,
    Math.round(docked.x * scale),
    Math.round(docked.y * scale),
    Math.round(docked.width * scale),
    Math.round(docked.height * scale),
    SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_NOSIZE
  );

  return docked;
}

/** Keep topmost / tool style while floating off the taskbar. */
export function promoteFloating(browserWindow) {
  const hwnd = hwndFromBuffer(browserWindow.getNativeWindowHandle());
  if (!hwnd) return false;
  const { shell } = findTrayNotify();
  applyToolWindowStyle(hwnd, shell && IsWindow(shell) ? shell : 0n);
  SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
  return true;
}

export function reassertTopmost(browserWindow) {
  const hwnd = hwndFromBuffer(browserWindow.getNativeWindowHandle());
  if (!hwnd) return false;
  const { shell } = findTrayNotify();
  if (!shell || !IsWindow(shell)) return false;
  SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, shell);
  SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
  return true;
}

/** Current window bounds in DIP, from the native GetWindowRect (not Electron's reported size). */
export function nativeWindowDipRect(browserWindow) {
  const hwnd = hwndFromBuffer(browserWindow?.getNativeWindowHandle?.());
  if (!hwnd) return null;
  const phy = rectOf(hwnd);
  if (!phy) return null;
  const { shell } = findTrayNotify();
  const scale = dpiScaleFor(shell && IsWindow(shell) ? shell : hwnd);
  return {
    x: phy.left / scale,
    y: phy.top / scale,
    width: (phy.right - phy.left) / scale,
    height: (phy.bottom - phy.top) / scale,
    scale,
  };
}

export function taskbarMetrics() {
  const { shell, notify, clock } = findTrayNotify();
  if (!shell) return null;
  return {
    shell: rectOf(shell),
    notify: rectOf(notify),
    clock: rectOf(clock),
  };
}

export function getCursorPos() {
  const pt = {};
  if (!GetCursorPos(pt)) return null;
  return { x: pt.x, y: pt.y };
}

export function isLeftButtonDown() {
  return (GetAsyncKeyState(VK_LBUTTON) & 0x8000) !== 0;
}

/**
 * Taskbar chrome theme from HKCU Themes\Personalize.
 * SystemUsesLightTheme=1 → light taskbar (dark text); else dark taskbar (light text).
 */
export function readTaskbarTheme() {
  try {
    const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize";
    const read = (name) => {
      try {
        const out = execFileSync("reg", ["query", key, "/v", name], { encoding: "utf8" });
        const m = out.match(/REG_DWORD\s+0x([0-9a-fA-F]+)/);
        return m ? parseInt(m[1], 16) : 0;
      } catch {
        return 0;
      }
    };
    const systemUsesLightTheme = read("SystemUsesLightTheme");
    const colorPrevalence = read("ColorPrevalence");
    return {
      scheme: systemUsesLightTheme ? "light" : "dark",
      systemUsesLightTheme,
      colorPrevalence,
    };
  } catch {
    return { scheme: "dark", systemUsesLightTheme: 0, colorPrevalence: 0 };
  }
}

function processImage(pid) {
  const handle = OpenProcess(0x1000, false, pid);
  if (!handle) return "";
  const buf = new Uint16Array(520);
  const size = [520];
  const ok = QueryFullProcessImageNameW(handle, 0, buf, size);
  CloseHandle(handle);
  if (!ok) return "";
  return utf16(buf, size[0]);
}

/** True while a screenshot tool is showing its capture overlay. */
export function screenshotOverlayActive() {
  if (process.platform !== "win32") return false;
  let active = false;
  const cb = koffi.register((hwnd) => {
    if (active || !IsWindowVisible(hwnd)) return true;
    const titleBuf = new Uint16Array(256);
    const title = utf16(titleBuf, GetWindowTextW(hwnd, titleBuf, 256));
    const classBuf = new Uint16Array(256);
    const cls = utf16(classBuf, GetClassNameW(hwnd, classBuf, 256));
    if (title === "Snipper - Snipaste") {
      active = true;
      return true;
    }
    if (/screenclipping|snippingtool|screensketch/i.test(cls) || /Screen clipping|截图/i.test(title)) {
      const pid = [0];
      GetWindowThreadProcessId(hwnd, pid);
      const image = processImage(pid[0]);
      if (/screenclippinghost|snippingtool|screensketch/i.test(image)) active = true;
    }
    return true;
  }, koffi.pointer(EnumWindowsProc));
  try {
    EnumWindows(cb, 0);
  } finally {
    koffi.unregister(cb);
  }
  return active;
}
