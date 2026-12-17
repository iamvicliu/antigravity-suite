'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, execFileSync } = require('child_process');

const LAUNCHER_APP_NAME = 'Antigravity 增强启动器.app';
const LAUNCHER_DISPLAY_NAME = 'Antigravity 增强启动器';
const LAUNCHER_BUNDLE_ID = 'com.antigravity-suite.cdp-launcher';
const LSR_REGISTER_BIN = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';

function buildLauncherInfoPlist(executableName = 'launcher') {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>${LAUNCHER_DISPLAY_NAME}</string>
  <key>CFBundleDisplayName</key>
  <string>${LAUNCHER_DISPLAY_NAME}</string>
  <key>CFBundleIdentifier</key>
  <string>${LAUNCHER_BUNDLE_ID}</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleExecutable</key>
  <string>${executableName}</string>
  <key>CFBundleIconFile</key>
  <string>icon.icns</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
`;
}

function buildLauncherScriptContent({ nodeBinDir = '', binPath = '', targetAppPath = '/Applications/Antigravity.app' } = {}) {
  const pathParts = [
    nodeBinDir,
    '/opt/homebrew/opt/node@22/bin',
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '$HOME/.local/bin',
    '$PATH'
  ].filter(Boolean);
  return `#!/usr/bin/env bash
export PATH="${pathParts.join(':')}"
BIN="${binPath}"
TARGET_APP="${targetAppPath}"
LOG_FILE="$HOME/Library/Logs/antigravity-hans.log"
mkdir -p "$HOME/Library/Logs"

notify() {
  osascript -e "display notification \\"$1\\" with title \\"${LAUNCHER_DISPLAY_NAME}\\"" >/dev/null 2>&1 || true
}

STATUS_JSON="$("$BIN" status --json 2>/dev/null || true)"

if printf '%s' "$STATUS_JSON" | grep -q '"running": true'; then
  open -a "$TARGET_APP"
  notify "正在重启并刷新增强插件..."
  "$BIN" stop >> "$LOG_FILE" 2>&1 || true
  if "$BIN" live >> "$LOG_FILE" 2>&1; then
    notify "增强插件已重启刷新完成！"
  else
    notify "插件刷新未完成，请在终端运行 ag-context-meter status 查看原因。"
  fi
  exit 0
fi

if printf '%s' "$STATUS_JSON" | grep -q '"hostProcessRunning": true'; then
  choice=$(osascript -e 'button returned of (display dialog "Antigravity 当前正在运行，但未开启增强所需的调试端口（2.33.0+ 默认关闭）。\\n\\n是否现在重启 Antigravity 并自动开启全部增强功能？" with title "${LAUNCHER_DISPLAY_NAME}" buttons {"取消", "重启并开启增强"} default button "重启并开启增强")' 2>/dev/null || echo "取消")
  if [ "$choice" != "重启并开启增强" ]; then
    exit 0
  fi
  notify "正在重启 Antigravity 并加载增强功能，请稍候..."
  if "$BIN" restart --force >> "$LOG_FILE" 2>&1; then
    notify "全部增强功能已加载完成！"
  else
    notify "重启挂载未完成，请打开终端运行 ag-context-meter status 查看原因。"
  fi
  exit 0
fi

notify "正在启动 Antigravity 增强版，请稍候..."
if "$BIN" open >> "$LOG_FILE" 2>&1; then
  notify "全部增强功能已加载完成！"
else
  notify "启动后未完成自动挂载，请在终端运行 ag-context-meter live。"
fi
`;
}

const C_WRAPPER_SOURCE = `#include <unistd.h>
#include <limits.h>
#include <libgen.h>
#include <stdio.h>
#include <string.h>
#include <mach-o/dyld.h>

int main(void) {
    char exe[PATH_MAX];
    uint32_t size = sizeof(exe);
    if (_NSGetExecutablePath(exe, &size) != 0) return 1;
    char dir[PATH_MAX];
    strncpy(dir, exe, sizeof(dir) - 1);
    dir[sizeof(dir) - 1] = '\\0';
    char *macos_dir = dirname(dir);
    char script[PATH_MAX];
    snprintf(script, sizeof(script), "%s/launch.sh", macos_dir);
    execl("/bin/bash", "bash", script, (char *)NULL);
    return 1;
}
`;

function buildSwiftIconGeneratorSource(srcIcnsPath, iconsetDir) {
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `import AppKit
import CoreGraphics
import Foundation

let srcIcns = "${esc(srcIcnsPath)}"
let iconsetDir = "${esc(iconsetDir)}"

guard let baseImage = NSImage(contentsOfFile: srcIcns) else {
    fputs("Failed to load base icon\\n", stderr)
    exit(1)
}

let size: CGFloat = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: Int(size),
    pixelsHigh: Int(size),
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!
rep.size = NSSize(width: size, height: size)

NSGraphicsContext.saveGraphicsState()
let nsCtx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = nsCtx
let ctx = nsCtx.cgContext
ctx.interpolationQuality = .high

baseImage.draw(
    in: NSRect(x: 0, y: 0, width: size, height: size),
    from: .zero,
    operation: .sourceOver,
    fraction: 1.0
)

let badgeDiameter: CGFloat = 344
let marginRight: CGFloat = 76
let marginBottom: CGFloat = 76
let badgeRect = CGRect(
    x: size - marginRight - badgeDiameter,
    y: marginBottom,
    width: badgeDiameter,
    height: badgeDiameter
)
let badgeCenter = CGPoint(x: badgeRect.midX, y: badgeRect.midY)

ctx.saveGState()
ctx.setShadow(
    offset: CGSize(width: 0, height: -10),
    blur: 24,
    color: NSColor.black.withAlphaComponent(0.38).cgColor
)
ctx.setFillColor(NSColor.white.cgColor)
ctx.fillEllipse(in: badgeRect)
ctx.restoreGState()

let borderWidth: CGFloat = 22
let innerRect = badgeRect.insetBy(dx: borderWidth, dy: borderWidth)
ctx.saveGState()
ctx.addEllipse(in: innerRect)
ctx.clip()

let colorSpace = CGColorSpaceCreateDeviceRGB()
let cBottom = NSColor(srgbRed: 0x7c/255.0, green: 0x3a/255.0, blue: 0xed/255.0, alpha: 1.0).cgColor
let cTop = NSColor(srgbRed: 0xa7/255.0, green: 0x8b/255.0, blue: 0xfa/255.0, alpha: 1.0).cgColor
let gradient = CGGradient(colorsSpace: colorSpace, colors: [cBottom, cTop] as CFArray, locations: [0.0, 1.0])!
ctx.drawLinearGradient(
    gradient,
    start: CGPoint(x: innerRect.minX, y: innerRect.minY),
    end: CGPoint(x: innerRect.maxX, y: innerRect.maxY),
    options: []
)
ctx.restoreGState()

ctx.saveGState()
ctx.translateBy(x: badgeCenter.x, y: badgeCenter.y)
ctx.scaleBy(x: 1.05, y: 1.05)
let bolt = CGMutablePath()
bolt.move(to: CGPoint(x: 16, y: 92))
bolt.addLine(to: CGPoint(x: -56, y: -6))
bolt.addLine(to: CGPoint(x: -4, y: -6))
bolt.addLine(to: CGPoint(x: -20, y: -92))
bolt.addLine(to: CGPoint(x: 56, y: 8))
bolt.addLine(to: CGPoint(x: 4, y: 8))
bolt.closeSubpath()

ctx.setShadow(
    offset: CGSize(width: 0, height: -3),
    blur: 8,
    color: NSColor.black.withAlphaComponent(0.22).cgColor
)
ctx.addPath(bolt)
ctx.setFillColor(NSColor.white.cgColor)
ctx.fillPath()
ctx.restoreGState()

NSGraphicsContext.restoreGraphicsState()

let masterImage = NSImage(size: NSSize(width: size, height: size))
masterImage.addRepresentation(rep)

let targets: [(String, Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

for (filename, px) in targets {
    let outRep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: px,
        pixelsHigh: px,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )!
    outRep.size = NSSize(width: px, height: px)
    NSGraphicsContext.saveGraphicsState()
    let c = NSGraphicsContext(bitmapImageRep: outRep)!
    NSGraphicsContext.current = c
    c.cgContext.interpolationQuality = .high
    masterImage.draw(
        in: NSRect(x: 0, y: 0, width: px, height: px),
        from: NSRect(x: 0, y: 0, width: size, height: size),
        operation: .copy,
        fraction: 1.0
    )
    NSGraphicsContext.restoreGraphicsState()
    guard let png = outRep.representation(using: .png, properties: [:]) else {
        fputs("Failed to encode \\(filename)\\n", stderr)
        exit(1)
    }
    let outUrl = URL(fileURLWithPath: iconsetDir).appendingPathComponent(filename)
    try png.write(to: outUrl)
}
`;
}

const PYTHON_DOCK_READ_SCRIPT = `
import json
import plistlib
import sys

raw = sys.stdin.buffer.read()
if not raw:
    print("[]")
    sys.exit(0)
dock_data = plistlib.loads(raw)
apps = dock_data.get("persistent-apps", [])
out = []
for item in apps:
    if not isinstance(item, dict):
        out.append({})
        continue
    td = item.get("tile-data", {})
    if not isinstance(td, dict):
        out.append({})
        continue
    fd = td.get("file-data", {})
    url = fd.get("_CFURLString", "") if isinstance(fd, dict) else ""
    out.append({
        "bundleId": td.get("bundle-identifier", ""),
        "url": str(url) if url else "",
    })
print(json.dumps(out))
`;

const PYTHON_DOCK_PIN_SCRIPT = `
import plistlib
import sys
import urllib.parse

export_path, updated_path, launcher_path, app_name, bundle_id = sys.argv[1:6]
with open(export_path, "rb") as f:
    dock_data = plistlib.load(f)

apps = dock_data.get("persistent-apps", [])

def matches_launcher(item):
    td = item.get("tile-data", {}) if isinstance(item, dict) else {}
    if td.get("bundle-identifier") == bundle_id:
        return True
    raw_url = td.get("file-data", {}).get("_CFURLString", "")
    decoded = urllib.parse.unquote(str(raw_url))
    return app_name in decoded

already_present = any(matches_launcher(item) for item in apps)
if not already_present:
    new_tile = {
        "tile-data": {
            "file-data": {
                "_CFURLString": launcher_path,
                "_CFURLStringType": 0,
            }
        },
        "tile-type": "file-tile",
    }
    insert_idx = len(apps)
    for idx, item in enumerate(apps):
        td = item.get("tile-data", {}) if isinstance(item, dict) else {}
        decoded = urllib.parse.unquote(str(td.get("file-data", {}).get("_CFURLString", "")))
        if "/Applications/Antigravity.app" in decoded and not matches_launcher(item):
            insert_idx = idx + 1
            break
    apps.insert(insert_idx, new_tile)
    dock_data["persistent-apps"] = apps
    print("PINNED")
else:
    print("ALREADY_PINNED")

with open(updated_path, "wb") as f:
    plistlib.dump(dock_data, f, fmt=plistlib.FMT_BINARY)
`;

const PYTHON_DOCK_REMOVE_SCRIPT = `
import plistlib
import sys
import urllib.parse

export_path, updated_path, app_name, bundle_id = sys.argv[1:5]
with open(export_path, "rb") as f:
    dock_data = plistlib.load(f)

apps = dock_data.get("persistent-apps", [])

def matches_launcher(item):
    td = item.get("tile-data", {}) if isinstance(item, dict) else {}
    if td.get("bundle-identifier") == bundle_id:
        return True
    raw_url = td.get("file-data", {}).get("_CFURLString", "")
    decoded = urllib.parse.unquote(str(raw_url))
    return app_name in decoded

kept = [item for item in apps if not matches_launcher(item)]
removed_count = len(apps) - len(kept)
if removed_count > 0:
    dock_data["persistent-apps"] = kept
    with open(updated_path, "wb") as f:
        plistlib.dump(dock_data, f, fmt=plistlib.FMT_BINARY)
print(removed_count)
`;

function createMacosDockLauncherManager(options = {}) {
  const platform = options.platform || process.platform;
  const homeDir = options.homeDir || os.homedir();
  const appDir = options.appDir || __dirname;
  const execFn = options.execFileSync || execFileSync;
  const execAsync = (cmd, args = [], opts = {}) => {
    if (options.execFileSync) {
      return Promise.resolve(options.execFileSync(cmd, args, opts));
    }
    return new Promise((resolve, reject) => {
      execFile(
        cmd,
        args,
        {
          encoding: opts.encoding || 'utf8',
          timeout: opts.timeout,
          maxBuffer: opts.maxBuffer || 8 * 1024 * 1024
        },
        (err, stdout) => {
          if (err) return reject(err);
          resolve(stdout);
        }
      );
    });
  };
  const nodeExecPath = options.nodeExecPath || process.execPath;

  const getLauncherAppPath = () => path.join(homeDir, 'Applications', LAUNCHER_APP_NAME);

  const hasCommand = (cmd) => {
    try {
      execFn('which', [cmd], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
      return true;
    } catch {
      return false;
    }
  };

  const resolveTargetAppPath = () => {
    if (options.targetAppPath) return options.targetAppPath;
    const systemApp = '/Applications/Antigravity.app';
    if (fs.existsSync(systemApp)) return systemApp;
    const userApp = path.join(homeDir, 'Applications', 'Antigravity.app');
    if (fs.existsSync(userApp)) return userApp;
    return systemApp;
  };

  const resolveBinPath = () => {
    if (options.binPath) return options.binPath;
    const localBin = path.join(homeDir, '.local', 'bin', 'ag-context-meter');
    if (fs.existsSync(localBin)) return localBin;
    return path.join(appDir, 'bin', 'ag-context-meter');
  };

  const resolveNodeBinDir = () => {
    try {
      return path.dirname(fs.realpathSync(nodeExecPath));
    } catch {
      return path.dirname(nodeExecPath || process.execPath);
    }
  };

  const readDockPersistentApps = () => {
    try {
      const plistRaw = execFn('defaults', ['export', 'com.apple.dock', '-'], {
        encoding: null,
        timeout: 4000,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      if (!plistRaw || plistRaw.length === 0) return [];
      const jsonText = execFn('python3', ['-c', PYTHON_DOCK_READ_SCRIPT], {
        input: plistRaw,
        encoding: 'utf8',
        timeout: 4000,
        stdio: ['pipe', 'pipe', 'pipe']
      });
      const parsed = JSON.parse(String(jsonText || '[]'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const findLauncherDockIndex = (apps) => {
    if (!Array.isArray(apps)) return -1;
    for (let i = 0; i < apps.length; i += 1) {
      const item = apps[i];
      if (!item || typeof item !== 'object') continue;
      const td = item['tile-data'];
      const bundleId = item.bundleId || td?.['bundle-identifier'];
      if (bundleId === LAUNCHER_BUNDLE_ID) return i;
      const rawUrl = item.url || td?.['file-data']?._CFURLString;
      if (typeof rawUrl === 'string' && rawUrl) {
        let decoded = rawUrl;
        try { decoded = decodeURIComponent(rawUrl); } catch {}
        if (decoded.includes(LAUNCHER_APP_NAME)) return i;
      }
    }
    return -1;
  };

  const getStatus = () => {
    if (platform !== 'darwin') {
      return {
        ok: true,
        supported: false,
        installed: false,
        pinned: false,
        appPath: '',
        dockIndex: -1,
        hasCustomIcon: false,
        launchMode: 'none'
      };
    }

    const appPath = getLauncherAppPath();
    const installed = fs.existsSync(appPath);
    const macosDir = path.join(appPath, 'Contents', 'MacOS');
    let launchMode = 'none';
    if (installed) {
      if (fs.existsSync(path.join(macosDir, 'launcher'))) launchMode = 'mach-o';
      else if (fs.existsSync(path.join(macosDir, 'applet'))) launchMode = 'applescript';
      else if (fs.existsSync(path.join(macosDir, 'launch')) || fs.existsSync(path.join(macosDir, 'launch.sh'))) launchMode = 'shell';
    }
    const hasCustomIcon = installed && fs.existsSync(path.join(appPath, 'Contents', 'Resources', 'icon.icns'));
    const apps = readDockPersistentApps();
    const dockIndex = findLauncherDockIndex(apps);

    return {
      ok: true,
      supported: true,
      installed,
      pinned: dockIndex >= 0,
      appPath,
      dockIndex,
      hasCustomIcon,
      launchMode
    };
  };

  const installAndPin = async () => {
    if (platform !== 'darwin') {
      return {
        ok: false,
        supported: false,
        errorCode: 'UNSUPPORTED_PLATFORM',
        error: '仅支持 macOS'
      };
    }

    const appPath = getLauncherAppPath();
    const macosDir = path.join(appPath, 'Contents', 'MacOS');
    const resDir = path.join(appPath, 'Contents', 'Resources');
    const targetAppPath = resolveTargetAppPath();
    const binPath = resolveBinPath();
    const nodeBinDir = resolveNodeBinDir();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-dock-launcher-'));

    try {
      fs.mkdirSync(macosDir, { recursive: true });
      fs.mkdirSync(resDir, { recursive: true });

      const launchShPath = path.join(macosDir, 'launch.sh');
      fs.writeFileSync(launchShPath, buildLauncherScriptContent({ nodeBinDir, binPath, targetAppPath }), { mode: 0o755 });
      fs.chmodSync(launchShPath, 0o755);

      let executableName = 'launch.sh';
      if (hasCommand('clang')) {
        const tmpC = path.join(tmpDir, 'launcher.c');
        const outBin = path.join(macosDir, 'launcher');
        fs.writeFileSync(tmpC, C_WRAPPER_SOURCE, 'utf8');
        await execAsync('clang', ['-O2', '-o', outBin, tmpC], { timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
        fs.chmodSync(outBin, 0o755);
        for (const oldName of ['launch', 'applet']) {
          try { fs.rmSync(path.join(macosDir, oldName), { force: true }); } catch {}
        }
        executableName = 'launcher';
      } else if (hasCommand('osacompile')) {
        const osaTmpApp = path.join(tmpDir, 'osa-wrapper.app');
        const osaScript = 'do shell script quoted form of (POSIX path of (path to me) & "Contents/MacOS/launch.sh")';
        await execAsync('osacompile', ['-o', osaTmpApp, '-e', osaScript], { timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
        const appletSrc = path.join(osaTmpApp, 'Contents', 'MacOS', 'applet');
        if (fs.existsSync(appletSrc)) {
          const appletDest = path.join(macosDir, 'applet');
          fs.copyFileSync(appletSrc, appletDest);
          fs.chmodSync(appletDest, 0o755);
          const scriptsSrc = path.join(osaTmpApp, 'Contents', 'Resources', 'Scripts');
          if (fs.existsSync(scriptsSrc)) {
            fs.cpSync(scriptsSrc, path.join(resDir, 'Scripts'), { recursive: true, force: true });
          }
          for (const oldName of ['launch', 'launcher']) {
            try { fs.rmSync(path.join(macosDir, oldName), { force: true }); } catch {}
          }
          executableName = 'applet';
        }
      }

      fs.writeFileSync(path.join(appPath, 'Contents', 'Info.plist'), buildLauncherInfoPlist(executableName), 'utf8');

      const srcIcns = path.join(targetAppPath, 'Contents', 'Resources', 'icon.icns');
      const destIcns = path.join(resDir, 'icon.icns');
      if (fs.existsSync(srcIcns)) {
        let customGenerated = false;
        if (hasCommand('swift') && hasCommand('iconutil')) {
          try {
            const iconsetDir = path.join(tmpDir, 'ag-launcher.iconset');
            const tmpSwift = path.join(tmpDir, 'gen-icon.swift');
            fs.mkdirSync(iconsetDir, { recursive: true });
            fs.writeFileSync(tmpSwift, buildSwiftIconGeneratorSource(srcIcns, iconsetDir), 'utf8');
            await execAsync('swift', [tmpSwift], { timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
            await execAsync('iconutil', ['-c', 'icns', iconsetDir, '-o', destIcns], { timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
            customGenerated = fs.existsSync(destIcns);
          } catch {
            customGenerated = false;
          }
        }
        if (!customGenerated) {
          fs.copyFileSync(srcIcns, destIcns);
        }
      }

      try {
        await execAsync('codesign', ['--force', '--deep', '--sign', '-', appPath], { timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch {}
      try {
        const now = new Date();
        fs.utimesSync(appPath, now, now);
      } catch {}
      try {
        if (fs.existsSync(LSR_REGISTER_BIN)) {
          await execAsync(LSR_REGISTER_BIN, ['-f', appPath], { timeout: 10000, stdio: ['ignore', 'pipe', 'pipe'] });
        }
      } catch {}

      const exportPlist = path.join(tmpDir, 'dock-export.plist');
      const updatedPlist = path.join(tmpDir, 'dock-updated.plist');
      await execAsync('defaults', ['export', 'com.apple.dock', exportPlist], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
      const pinRes = String(await execAsync('python3', [
        '-c',
        PYTHON_DOCK_PIN_SCRIPT,
        exportPlist,
        updatedPlist,
        appPath,
        LAUNCHER_APP_NAME,
        LAUNCHER_BUNDLE_ID
      ], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }) || '').trim();

      if (pinRes === 'PINNED' && fs.existsSync(updatedPlist)) {
        await execAsync('defaults', ['import', 'com.apple.dock', updatedPlist], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
        await execAsync('killall', ['Dock'], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
      } else if (pinRes === 'ALREADY_PINNED') {
        try {
          await execAsync('killall', ['Dock'], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch {}
      }

      return {
        ...getStatus(),
        ok: true,
        action: pinRes === 'ALREADY_PINNED' ? 'refreshed' : 'installed'
      };
    } catch (err) {
      return {
        ok: false,
        supported: true,
        errorCode: 'INSTALL_FAILED',
        error: err && err.message ? err.message : String(err)
      };
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  };

  const removeAndUninstall = async () => {
    if (platform !== 'darwin') {
      return {
        ok: false,
        supported: false,
        errorCode: 'UNSUPPORTED_PLATFORM',
        error: '仅支持 macOS'
      };
    }

    const appPath = getLauncherAppPath();
    const expectedResolved = path.resolve(path.join(homeDir, 'Applications', LAUNCHER_APP_NAME));
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-dock-remove-'));
    let removedFromDock = false;
    let deletedApp = false;

    try {
      const exportPlist = path.join(tmpDir, 'dock-export.plist');
      const updatedPlist = path.join(tmpDir, 'dock-updated.plist');
      await execAsync('defaults', ['export', 'com.apple.dock', exportPlist], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
      const removedCountRaw = String(await execAsync('python3', [
        '-c',
        PYTHON_DOCK_REMOVE_SCRIPT,
        exportPlist,
        updatedPlist,
        LAUNCHER_APP_NAME,
        LAUNCHER_BUNDLE_ID
      ], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] }) || '0').trim();
      const removedCount = Number.parseInt(removedCountRaw, 10) || 0;
      if (removedCount > 0 && fs.existsSync(updatedPlist)) {
        await execAsync('defaults', ['import', 'com.apple.dock', updatedPlist], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
        await execAsync('killall', ['Dock'], { timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'] });
        removedFromDock = true;
      }

      if (path.resolve(appPath) === expectedResolved && fs.existsSync(appPath)) {
        fs.rmSync(appPath, { recursive: true, force: true });
        deletedApp = !fs.existsSync(appPath);
      }

      return {
        ...getStatus(),
        ok: true,
        removedFromDock,
        deletedApp
      };
    } catch (err) {
      return {
        ok: false,
        supported: true,
        removedFromDock,
        deletedApp,
        errorCode: 'REMOVE_FAILED',
        error: err && err.message ? err.message : String(err)
      };
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  };

  const revealLauncherApp = () => {
    if (platform !== 'darwin') {
      return {
        ok: false,
        supported: false,
        errorCode: 'UNSUPPORTED_PLATFORM',
        error: '仅支持 macOS'
      };
    }
    const appPath = getLauncherAppPath();
    if (!fs.existsSync(appPath)) {
      return {
        ok: false,
        supported: true,
        errorCode: 'NOT_INSTALLED',
        error: '尚未创建程序坞增强启动器'
      };
    }
    try {
      execFn('open', ['-R', appPath], { timeout: 4000, stdio: ['ignore', 'pipe', 'pipe'] });
      return { ok: true, supported: true, appPath };
    } catch (err) {
      return {
        ok: false,
        supported: true,
        errorCode: 'REVEAL_FAILED',
        error: err && err.message ? err.message : String(err)
      };
    }
  };

  return {
    getStatus,
    installAndPin,
    removeAndUninstall,
    revealLauncherApp
  };
}

module.exports = {
  LAUNCHER_APP_NAME,
  LAUNCHER_DISPLAY_NAME,
  LAUNCHER_BUNDLE_ID,
  buildLauncherInfoPlist,
  buildLauncherScriptContent,
  createMacosDockLauncherManager
};
