# Memento Connettore - icona nell'area di notifica di Windows.
# Avvia il connettore (senza finestra), lo riavvia se si chiude da solo,
# avvisa quando un telefono chiede di collegarsi. Menu: Apri, Avvia con
# Windows, Esci. Lanciato da "Memento Connettore.vbs" (niente console).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe = Join-Path $here 'memento-connettore.exe'
$script = Join-Path $here 'app\connettore\service.js'
$port = 47600
$base = "http://127.0.0.1:$port"
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Memento Connettore.lnk'
$launcher = Join-Path $here 'Memento Connettore.vbs'

# Una sola icona per utente.
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\MementoConnettoreTray', [ref]$created)
if (-not $created) { Start-Process "$base/"; exit }

function Test-Alive {
  try { Invoke-RestMethod -Uri "$base/api/relay/info" -TimeoutSec 2 | Out-Null; return $true } catch { return $false }
}
$proc = $null
$restarts = @()
function Start-Connettore {
  if (Test-Alive) { return }
  $script:proc = Start-Process -FilePath $exe -ArgumentList @("`"$script`"") -WindowStyle Hidden -PassThru
}

$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Icon = New-Object System.Drawing.Icon (Join-Path $here 'icon.ico')
$icon.Text = 'Memento Connettore'
$icon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('Apri Memento Connettore')
$open.Font = New-Object System.Drawing.Font($open.Font, [System.Drawing.FontStyle]::Bold)
$auto = New-Object System.Windows.Forms.ToolStripMenuItem 'Avvia con Windows'
$auto.Checked = Test-Path $startup
[void]$menu.Items.Add($auto)
[void]$menu.Items.Add('-')
$quit = $menu.Items.Add('Esci')
$icon.ContextMenuStrip = $menu

$open.add_Click({ Start-Process "$base/" })
$icon.add_DoubleClick({ Start-Process "$base/" })
$icon.add_BalloonTipClicked({ Start-Process "$base/" })
$auto.add_Click({
  if (Test-Path $startup) { Remove-Item $startup -Force }
  else {
    $sh = New-Object -ComObject WScript.Shell
    $lnk = $sh.CreateShortcut($startup)
    $lnk.TargetPath = "$env:WINDIR\System32\wscript.exe"
    $lnk.Arguments = "`"$launcher`""
    $lnk.IconLocation = (Join-Path $here 'icon.ico')
    $lnk.Save()
  }
  $auto.Checked = Test-Path $startup
})
$quitting = $false
$quit.add_Click({
  $script:quitting = $true
  if ($script:proc -and -not $script:proc.HasExited) { try { $script:proc.Kill() } catch {} }
  $icon.Visible = $false
  [System.Windows.Forms.Application]::Exit()
})

Start-Connettore

# Ogni 3 secondi: connettore vivo? richieste nuove?
$known = @{}
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 3000
$timer.add_Tick({
  if ($script:quitting) { return }
  try {
    $st = Invoke-RestMethod -Uri "$base/admin/status" -Headers @{ 'X-Memento-Admin' = '1' } -TimeoutSec 2
    foreach ($r in $st.requests) {
      if (-not $known.ContainsKey($r.id)) {
        $known[$r.id] = $true
        $icon.ShowBalloonTip(10000, 'Memento Connettore', "$($r.name) chiede di collegarsi - codice $($r.code)", [System.Windows.Forms.ToolTipIcon]::Info)
      }
    }
    if ($st.update.available -and -not $known.ContainsKey('upd' + $st.update.available.version)) {
      $known['upd' + $st.update.available.version] = $true
      $icon.ShowBalloonTip(10000, 'Memento Connettore', "Versione $($st.update.available.version) disponibile", [System.Windows.Forms.ToolTipIcon]::Info)
    }
    $icon.Text = "Memento Connettore - telefoni: $($st.devices)"
  } catch {
    # spento: lo si riavvia, al massimo 5 volte in 10 minuti
    $now = Get-Date
    $script:restarts = @($script:restarts | Where-Object { ($now - $_).TotalMinutes -lt 10 })
    if ($script:restarts.Count -lt 5) { $script:restarts += $now; Start-Connettore }
    else { $icon.Text = 'Memento Connettore - fermo (vedi connettore.log)' }
  }
})
$timer.Start()
[System.Windows.Forms.Application]::Run()
$mutex.ReleaseMutex()
