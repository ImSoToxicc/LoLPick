// LoLPick icon in the taskbar notification area.
// No native module: a small PowerShell script (WinForms NotifyIcon, available on every Windows
// 10/11) shows the icon and its menu. It writes clicks to stdout ("open", "reload", "quit") and
// reads Node's commands from stdin ("tip\t<text>", "balloon\t<title>\t<text>", "exit").
// If Node disappears, stdin closes and the icon goes away with it.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { POWERSHELL } from './winpaths.js';

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Menu in LoLPick's colours: dark background, rounded gold hover, Segoe MDL2 icons,
# rounded corners (Windows 11), sharp text on scaled (DPI) screens.
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public static class LpNative {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
    [DllImport("shell32.dll")] static extern int SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string id);
    // Windows application identity: notifications are attributed to "LoLPick" (name and icon declared
    // in HKCU\Software\Classes\AppUserModelId\LoLPick) rather than to PowerShell.
    public static void AppId(string id) {
        try { SetCurrentProcessExplicitAppUserModelID(id); } catch { }
    }
    public static void Dpi() {
        try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); }
        catch { try { SetProcessDPIAware(); } catch { } }
    }
    // Rounded corners + subtle gold border (Windows 11; ignored elsewhere).
    public static void Style(IntPtr hwnd) {
        try {
            int round = 2; DwmSetWindowAttribute(hwnd, 33, ref round, 4);
            int border = 0x002C3E4A; DwmSetWindowAttribute(hwnd, 34, ref border, 4);
        } catch { }
    }
}

public class LpColors : ProfessionalColorTable {
    public static readonly Color Bg = Color.FromArgb(15, 22, 36);
    public static readonly Color Hover = Color.FromArgb(33, 46, 70);
    public static readonly Color Line = Color.FromArgb(38, 50, 74);
    public static readonly Color Border = Color.FromArgb(74, 62, 44);
    public override Color ToolStripDropDownBackground { get { return Bg; } }
    public override Color ImageMarginGradientBegin { get { return Bg; } }
    public override Color ImageMarginGradientMiddle { get { return Bg; } }
    public override Color ImageMarginGradientEnd { get { return Bg; } }
    public override Color MenuBorder { get { return Border; } }
    public override Color MenuItemBorder { get { return Hover; } }
    public override Color MenuItemSelected { get { return Hover; } }
    public override Color MenuItemSelectedGradientBegin { get { return Hover; } }
    public override Color MenuItemSelectedGradientEnd { get { return Hover; } }
    public override Color SeparatorDark { get { return Line; } }
    public override Color SeparatorLight { get { return Line; } }
}

// Item tag: "glyph|kind" (kind: header, danger, or empty).
public class LpRenderer : ToolStripProfessionalRenderer {
    static readonly Color Text = Color.FromArgb(235, 231, 220);
    static readonly Color Gold = Color.FromArgb(240, 217, 160);
    static readonly Color Muted = Color.FromArgb(150, 160, 180);
    static readonly Color Danger = Color.FromArgb(255, 112, 126);
    public LpRenderer() : base(new LpColors()) { RoundedEdges = false; }

    static string Part(ToolStripItem item, int i) {
        var tag = item.Tag as string;
        if (tag == null) return "";
        var parts = tag.Split('|');
        return parts.Length > i ? parts[i] : "";
    }

    protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) {
        using (var b = new SolidBrush(LpColors.Bg)) e.Graphics.FillRectangle(b, e.AffectedBounds);
    }

    protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e) {
        var r = new Rectangle(0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1);
        using (var p = new Pen(LpColors.Border)) e.Graphics.DrawRectangle(p, r);
    }

    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e) {
        if (!e.Item.Selected || !e.Item.Enabled) return;
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        // Same margin left and right, computed from the real width of the menu.
        int left = 6 - e.Item.Bounds.X, right = e.ToolStrip.Width - 6 - e.Item.Bounds.X;
        var r = new Rectangle(left, 1, right - left, e.Item.Height - 2);
        var fill = Part(e.Item, 1) == "danger" ? Color.FromArgb(70, 30, 40) : LpColors.Hover;
        using (var path = Rounded(r, 6)) using (var b = new SolidBrush(fill)) g.FillPath(b, path);
    }

    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) {
        var kind = Part(e.Item, 1);
        var glyph = Part(e.Item, 0);
        Color c = kind == "header" ? Gold
            : kind == "danger" && e.Item.Selected ? Danger
            : e.Item.Selected ? Gold : Text;
        int x = 16;
        if (glyph.Length > 0) {
            using (var f = new Font("Segoe MDL2 Assets", 10f))
                TextRenderer.DrawText(e.Graphics, glyph, f, new Rectangle(x, 0, 18, e.Item.Height), kind == "header" ? Gold : (e.Item.Selected ? c : Muted),
                    TextFormatFlags.VerticalCenter | TextFormatFlags.HorizontalCenter | TextFormatFlags.NoPadding);
            x += 28;
        }
        var flags = TextFormatFlags.VerticalCenter | TextFormatFlags.Left | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
        TextRenderer.DrawText(e.Graphics, e.Text, e.TextFont, new Rectangle(x, 0, e.Item.Width - x - 12, e.Item.Height), c, flags);
    }

    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e) {
        int y = e.Item.Height / 2;
        using (var p = new Pen(LpColors.Line)) e.Graphics.DrawLine(p, 12 - e.Item.Bounds.X, y, e.ToolStrip.Width - 12 - e.Item.Bounds.X, y);
    }

    static GraphicsPath Rounded(Rectangle r, int radius) {
        int d = radius * 2;
        var p = new GraphicsPath();
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }
}
'@
[LpNative]::Dpi()

# Notification name and icon: declared for the "LoLPick" identifier (per-user key, rewritten on
# every start to follow the icon's location), then assigned to this process.
try {
  $aumid = 'HKCU:\Software\Classes\AppUserModelId\LoLPick'
  if (-not (Test-Path $aumid)) { New-Item -Path $aumid -Force | Out-Null }
  Set-ItemProperty -Path $aumid -Name DisplayName -Value 'LoLPick'
  if ($env:LOLPICK_ICON -like '*.ico') { Set-ItemProperty -Path $aumid -Name IconUri -Value $env:LOLPICK_ICON }
  Set-ItemProperty -Path $aumid -Name IconBackgroundColor -Value 'FF070B14'
} catch { }
[LpNative]::AppId('LoLPick')

# Modern Windows notification in LoLPick's name (identity declared above); otherwise the
# classic balloon of the icon.
function Show-Notification($title, $text) {
  try {
    [void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
    [void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]
    $t = [Security.SecurityElement]::Escape($title)
    $b = [Security.SecurityElement]::Escape($text)
    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>")
    $toast = New-Object Windows.UI.Notifications.ToastNotification $xml
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('LoLPick').Show($toast)
  } catch {
    $ni.ShowBalloonTip(5000, $title, $text, [System.Windows.Forms.ToolTipIcon]::None)
  }
}
[System.Windows.Forms.Application]::EnableVisualStyles()

$ni = New-Object System.Windows.Forms.NotifyIcon
try {
  if ($env:LOLPICK_ICON -like '*.ico') { $ni.Icon = New-Object System.Drawing.Icon($env:LOLPICK_ICON) }
  else { $ni.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:LOLPICK_ICON) }
} catch { $ni.Icon = [System.Drawing.SystemIcons]::Application }
$ni.Text = 'LoLPick'

function Send($m) { [Console]::Out.WriteLine($m); [Console]::Out.Flush() }

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$menu.Renderer = New-Object LpRenderer
$menu.ShowImageMargin = $false
$menu.ShowCheckMargin = $false
$menu.BackColor = [LpColors]::Bg
$menu.Padding = New-Object System.Windows.Forms.Padding(0, 6, 0, 6)
$font = New-Object System.Drawing.Font('Segoe UI', 9.75)
$menu.Font = $font
$menu.add_Opened({ [LpNative]::Style($menu.Handle) })

# Menu width: longest text + room for the icon drawn by LpRenderer (44 px on the left) + right
# margin. All items and the menu take that width, so the hover area covers the whole menu.
# Recomputed whenever the header changes, before opening: the menu measures itself before the
# Opening event fires.
function Update-MenuSize {
  $w = 0
  foreach ($it in $menu.Items) {
    if ($it -is [System.Windows.Forms.ToolStripMenuItem]) {
      $tw = [System.Windows.Forms.TextRenderer]::MeasureText($it.Text, $it.Font).Width
      if ($tw -gt $w) { $w = $tw }
    }
  }
  $w = $w + 44 + 36
  $h = [System.Windows.Forms.TextRenderer]::MeasureText('Ag', $menu.Font).Height + 16
  $total = $menu.Padding.Vertical + 2
  foreach ($it in $menu.Items) {
    if ($it -is [System.Windows.Forms.ToolStripMenuItem]) { $it.AutoSize = $false; $it.Width = $w; $it.Height = $h }
    else { $it.AutoSize = $false; $it.Width = $w }
    $total += $it.Height + $it.Margin.Vertical
  }
  # Otherwise the menu computes its width its own way (no room for icons): force the size.
  $menu.AutoSize = $false
  $menu.Size = New-Object System.Drawing.Size(($w + 2), $total)
}

function Add-Item($text, $glyph, $kind, $action) {
  $item = New-Object System.Windows.Forms.ToolStripMenuItem($text)
  $item.Tag = "$glyph|$kind"
  if ($action) { $item.add_Click($action) }
  [void]$menu.Items.Add($item)
  return $item
}
function Add-Separator { $s = New-Object System.Windows.Forms.ToolStripSeparator; $s.Margin = New-Object System.Windows.Forms.Padding(0, 3, 0, 3); [void]$menu.Items.Add($s) }

# Header: name + League state (updated by LoLPick), not clickable.
$header = Add-Item 'LoLPick' ([string][char]0xE7FC) 'header' $null
$header.Font = New-Object System.Drawing.Font('Segoe UI Semibold', 9.75)
$header.Enabled = $false
Add-Separator
[void](Add-Item $env:LOLPICK_OPEN ([string][char]0xE8A7) '' { Send 'open' })
[void](Add-Item $env:LOLPICK_RELOAD ([string][char]0xE72C) '' { Send 'reload' })
Add-Separator
[void](Add-Item $env:LOLPICK_QUIT ([string][char]0xE7E8) 'danger' { Send 'quit' })
Update-MenuSize
$ni.ContextMenuStrip = $menu
$ni.add_MouseClick({ param($s, $e) if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Send 'open' } })
$ni.Visible = $true
Send 'ready'

# Truly asynchronous stdin read: [Console]::In.ReadLineAsync() is synchronous under PowerShell 5.1
# (.NET Framework) and would block the UI thread (frozen right-click menu).
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$script:task = $reader.ReadLineAsync()
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 200
$timer.add_Tick({
  while ($script:task.IsCompleted) {
    $line = $script:task.Result
    if ($line -eq $null) { $timer.Stop(); $ni.Visible = $false; [System.Windows.Forms.Application]::Exit(); return }
    $p = $line.Split([char]9)
    switch ($p[0]) {
      'tip' {
        $t = $p[1]
        $ht = $t -replace '^LoLPick — ', ''
        if ($ht.Length) { $ht = $ht.Substring(0, 1).ToUpper() + $ht.Substring(1) }
        $header.Text = $ht
        Update-MenuSize
        if ($t.Length -gt 63) { $t = $t.Substring(0, 63) }
        $ni.Text = $t
      }
      'balloon' { Show-Notification $p[1] $p[2] }
      'exit' { $timer.Stop(); $ni.Visible = $false; [System.Windows.Forms.Application]::Exit(); return }
    }
    $script:task = $reader.ReadLineAsync()
  }
})
$timer.Start()
[System.Windows.Forms.Application]::Run()
$ni.Visible = $false
$ni.Dispose()
`;

// The script is written to the data folder and run with -File (UTF-8 with BOM for PowerShell 5.1):
// easier to read and less suspicious to antivirus software than -EncodedCommand.
// onExit: called if the icon disappears unexpectedly (PowerShell crashed, killed…).
export function startTray({ iconPath, scriptDir, labels, onCommand, onExit = () => {}, log = () => {} }) {
  const scriptPath = path.join(scriptDir, 'tray.ps1');
  fs.writeFileSync(scriptPath, '﻿' + SCRIPT.trim() + '\r\n', 'utf8');
  const child = spawn(
    POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, LOLPICK_ICON: iconPath, LOLPICK_OPEN: labels.open, LOLPICK_RELOAD: labels.reload, LOLPICK_QUIT: labels.quit } },
  );
  const tray = { alive: true, ready: false, stopping: false };
  let ended = false;
  const end = (why) => {
    if (ended) return;
    ended = true;
    tray.alive = false;
    log(`[tray] icône fermée (${why})`);
    if (!tray.stopping) onExit(why);
  };
  child.on('error', (e) => end(`PowerShell impossible à lancer : ${e.message}`));
  child.on('exit', (code) => end(`code ${code}`));
  child.stdin.on('error', () => {});
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const cmd = line.trim();
    if (cmd === 'ready') {
      tray.ready = true;
      log('[tray] icône affichée');
    } else if (cmd) onCommand(cmd);
  });
  readline.createInterface({ input: child.stderr }).on('line', (l) => {
    if (l.trim() && !l.startsWith('#< CLIXML') && !l.startsWith('<Objs')) log(`[tray] ${l}`);
  });

  const write = (...parts) => {
    if (!tray.alive) return;
    child.stdin.write(parts.map((p) => String(p).replace(/[\t\r\n]+/g, ' ')).join('\t') + '\n');
  };
  let lastTip = '';
  tray.tip = (text) => {
    if (text !== lastTip) write('tip', (lastTip = text));
  };
  tray.balloon = (title, text) => write('balloon', title, text);
  tray.stop = () => {
    tray.stopping = true;
    write('exit');
    try {
      child.stdin.end();
    } catch {
      /* already closed */
    }
    setTimeout(() => tray.alive && child.kill(), 1500).unref();
  };
  return tray;
}
