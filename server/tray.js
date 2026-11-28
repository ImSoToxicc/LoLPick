// Icône LoLPick dans la zone de notification de la barre des tâches.
// Pas de module natif : un petit script PowerShell (WinForms NotifyIcon, présent sur tout Windows 10/11)
// affiche l'icône et son menu. Il écrit les clics sur stdout ("open", "reload", "quit") et lit
// sur stdin les commandes de Node ("tip\t<texte>", "balloon\t<titre>\t<texte>", "exit").
// Si Node disparaît, stdin se ferme et l'icône s'en va avec lui.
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
[System.Windows.Forms.Application]::EnableVisualStyles()

$ni = New-Object System.Windows.Forms.NotifyIcon
try {
  if ($env:LOLPICK_ICON -like '*.ico') { $ni.Icon = New-Object System.Drawing.Icon($env:LOLPICK_ICON) }
  else { $ni.Icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:LOLPICK_ICON) }
} catch { $ni.Icon = [System.Drawing.SystemIcons]::Application }
$ni.Text = 'LoLPick'

function Send($m) { [Console]::Out.WriteLine($m); [Console]::Out.Flush() }

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('Ouvrir LoLPick')
$open.Font = New-Object System.Drawing.Font($open.Font, [System.Drawing.FontStyle]::Bold)
$open.add_Click({ Send 'open' })
$reload = $menu.Items.Add('Recharger')
$reload.add_Click({ Send 'reload' })
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$quit = $menu.Items.Add('Quitter LoLPick')
$quit.add_Click({ Send 'quit' })
$ni.ContextMenuStrip = $menu
$ni.add_MouseClick({ param($s, $e) if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Send 'open' } })
$ni.Visible = $true
Send 'ready'

# Lecture de stdin vraiment asynchrone : [Console]::In.ReadLineAsync() est synchrone sous
# PowerShell 5.1 (.NET Framework) et bloquerait le fil de l'interface (menu clic droit figé).
$reader = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$script:task = $reader.ReadLineAsync()
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 200
$timer.add_Tick({
  if ($env:LOLPICK_TRAY_DEBUG) { Send 'tick' }
  while ($script:task.IsCompleted) {
    $line = $script:task.Result
    if ($line -eq $null) { $timer.Stop(); $ni.Visible = $false; [System.Windows.Forms.Application]::Exit(); return }
    $p = $line.Split([char]9)
    switch ($p[0]) {
      'tip' { $t = $p[1]; if ($t.Length -gt 63) { $t = $t.Substring(0, 63) }; $ni.Text = $t }
      'balloon' { $ni.ShowBalloonTip(5000, $p[1], $p[2], [System.Windows.Forms.ToolTipIcon]::None) }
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

// Le script est écrit dans le dossier de données puis lancé avec -File (UTF-8 avec BOM pour
// PowerShell 5.1) : plus lisible et moins suspect pour les antivirus qu'un -EncodedCommand.
export function startTray({ iconPath, scriptDir, onCommand, log = () => {} }) {
  const scriptPath = path.join(scriptDir, 'tray.ps1');
  fs.writeFileSync(scriptPath, '﻿' + SCRIPT.trim() + '\r\n', 'utf8');
  const child = spawn(
    POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', scriptPath],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, LOLPICK_ICON: iconPath } },
  );
  const tray = { alive: true, ready: false };
  child.on('error', (e) => {
    tray.alive = false;
    log(`[tray] impossible de lancer PowerShell : ${e.message}`);
  });
  child.on('exit', (code) => {
    tray.alive = false;
    log(`[tray] icône fermée (code ${code})`);
  });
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
    write('exit');
    try {
      child.stdin.end();
    } catch {
      /* déjà fermé */
    }
    setTimeout(() => tray.alive && child.kill(), 1500).unref();
  };
  return tray;
}
