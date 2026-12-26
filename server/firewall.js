// Pare-feu Windows : LoLPick doit accepter les connexions entrantes du téléphone.
// Au 1er lancement Windows demande l'autorisation ; un « Annuler », ou une autorisation limitée aux
// réseaux privés alors que le Wi-Fi est classé « Public », bloque le téléphone sans message.
// check() lit les règles (sans droits admin) ; fix() les corrige après une demande UAC.
import { execFile } from 'node:child_process';
import { POWERSHELL } from './winpaths.js';

const CHECK = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$exe = $env:LOLPICK_EXE
$cats = @(Get-NetConnectionProfile -ErrorAction SilentlyContinue | ForEach-Object {
  $c = [string]$_.NetworkCategory; if ($c -eq 'DomainAuthenticated') { 'Domain' } else { $c } } | Select-Object -Unique)
if ($cats.Count -eq 0) { $cats = @('Public') }
$active = @(Get-NetFirewallProfile -Name $cats | Where-Object { $_.Enabled -eq $true } | ForEach-Object { [string]$_.Name })
$rules = @(Get-NetFirewallApplicationFilter -Program $exe -ErrorAction SilentlyContinue | Get-NetFirewallRule |
  Where-Object { [string]$_.Enabled -eq 'True' -and [string]$_.Direction -eq 'Inbound' })
function Covers($r, $c) { $p = [string]$r.Profile; ($p -eq 'Any') -or ($p -match $c) }
$blocked = $false; $allowed = $true
foreach ($c in $active) {
  if (@($rules | Where-Object { [string]$_.Action -eq 'Block' -and (Covers $_ $c) }).Count) { $blocked = $true }
  if (-not @($rules | Where-Object { [string]$_.Action -eq 'Allow' -and (Covers $_ $c) }).Count) { $allowed = $false }
}
[pscustomobject]@{ categories = $cats; active = $active; blocked = $blocked; allowed = $allowed } | ConvertTo-Json -Compress
`;

// Chaîne PowerShell entre apostrophes (les apostrophes typographiques en sont aussi pour PowerShell).
const psQuote = (s) => `'${s.replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;

// Exécuté en administrateur : retire les règles de blocage de l'exe et l'autorise sur tous les profils,
// mais seulement pour les appareils du sous-réseau. Passé en ligne de commande et non dans un fichier :
// un autre programme pourrait modifier le fichier pendant la demande UAC et s'exécuter en administrateur.
export const fixScript = (exe) =>
  [
    "$ErrorActionPreference = 'Stop'",
    `$exe = ${psQuote(exe)}`,
    "Get-NetFirewallApplicationFilter -Program $exe -ErrorAction SilentlyContinue | Get-NetFirewallRule | Where-Object { [string]$_.Direction -eq 'Inbound' -and ([string]$_.Action -eq 'Block' -or $_.DisplayName -eq 'LoLPick') } | Remove-NetFirewallRule",
    "New-NetFirewallRule -DisplayName 'LoLPick' -Description 'Télécommande LoLPick (téléphone sur le réseau local)' -Direction Inbound -Program $exe -Action Allow -Profile Any -RemoteAddress LocalSubnet | Out-Null",
  ].join('; ');

// Lance l'administrateur via UAC et attend la fin ; échoue si l'utilisateur refuse.
const ELEVATE = String.raw`
$ErrorActionPreference = 'Stop'
$a = '-NoProfile -NonInteractive -WindowStyle Hidden -Command "' + $env:LOLPICK_FIX + '"'
$p = Start-Process -FilePath $env:LOLPICK_PS -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList $a
exit $p.ExitCode
`;

// PowerShell renvoie ses erreurs en CLIXML quand sa sortie est redirigée : on garde le texte.
function cleanStderr(s) {
  if (!s.includes('#< CLIXML')) return s;
  const parts = [...s.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)].map((m) => m[1]);
  return parts
    .join('')
    .replace(/_x000D__x000A_/g, '\n')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function runPs(script, env, timeout) {
  return new Promise((resolve) => {
    execFile(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout, env: { ...process.env, ...env }, encoding: 'utf8' },
      (err, stdout, stderr) => resolve({ err, stdout: stdout || '', stderr: cleanStderr(stderr || '') }),
    );
  });
}

// 'ok' | 'off' (pare-feu désactivé) | 'blocked' | 'missing' (aucune autorisation) | 'unknown'
export async function checkFirewall(exe) {
  const { err, stdout } = await runPs(CHECK, { LOLPICK_EXE: exe }, 30000);
  try {
    const j = JSON.parse(stdout.trim().split(/\r?\n/).pop());
    const active = [].concat(j.active || []);
    const network = [].concat(j.categories || [])[0] || '';
    if (!active.length) return { status: 'off', network };
    if (j.blocked) return { status: 'blocked', network };
    return { status: j.allowed ? 'ok' : 'missing', network };
  } catch {
    return { status: 'unknown', error: err?.message };
  }
}

export async function fixFirewall(exe) {
  const { err, stderr } = await runPs(ELEVATE, { LOLPICK_FIX: fixScript(exe), LOLPICK_PS: POWERSHELL }, 120000);
  if (err) {
    const cancelled = /annul|cancel/i.test(stderr);
    throw new Error(cancelled ? "Autorisation administrateur refusée" : `Échec : ${stderr.split(/\r?\n/).find((l) => l.trim()) || err.message}`);
  }
}
