param(
  [string]$ApiUrl = "https://sensa-o-mix.ultranetinformatica17.workers.dev",
  [securestring]$PrinterToken
)
$ErrorActionPreference = "Stop"
$root = Join-Path $env:LOCALAPPDATA "SensacaoMixPrinter"
$agentPath = Join-Path $root "agente.ps1"
$trayPath = Join-Path $root "bandeja.ps1"
$configPath = Join-Path $root "config.json"
$heartbeatPath = Join-Path $root "conexao.txt"
$deviceId = [guid]::NewGuid().ToString()
if(Test-Path -LiteralPath $configPath){
  $previous = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
  if($previous.deviceId){$deviceId = $previous.deviceId}
  if(-not $PrinterToken -and $previous.protectedToken -and $previous.apiUrl -and $previous.apiUrl.TrimEnd('/') -eq $ApiUrl.TrimEnd('/')){
    try {$PrinterToken = ConvertTo-SecureString $previous.protectedToken} catch {}
  }
}
if(([uri]$ApiUrl).Scheme -ne "https"){throw "Use o endereco HTTPS do site."}
$base = $ApiUrl.TrimEnd('/')
for($validation=0; $validation -lt 2; $validation++){
  if(-not $PrinterToken){$PrinterToken = Read-Host "Informe o PRINTER_TOKEN do Cloudflare" -AsSecureString}
  if($PrinterToken.Length -eq 0){throw "O token precisa ser informado."}
  $credential = New-Object System.Management.Automation.PSCredential("impressora", $PrinterToken)
  $headers = @{Authorization = "Bearer " + $credential.GetNetworkCredential().Password}
  try {
    Invoke-RestMethod -Uri "$base/api/print/next" -Method Post -Headers $headers -ContentType "application/json" -Body '{}' -TimeoutSec 15 | Out-Null
    break
  } catch {
    if(-not $_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 401){
      throw "Nao consegui conectar ao site. Verifique a internet e tente novamente."
    }
    if($validation -eq 1){throw "Token recusado. Confira se usou o PRINTER_TOKEN e tente novamente."}
    Write-Host "Token recusado. Informe o PRINTER_TOKEN atual, que e diferente da senha do painel." -ForegroundColor Yellow
    $PrinterToken = $null
  }
}
New-Item -ItemType Directory -Force -Path $root | Out-Null
$agent = @'
param([Parameter(Mandatory=$true)][string]$ConfigPath)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$base = $cfg.apiUrl.TrimEnd("/")
$secureToken = ConvertTo-SecureString $cfg.protectedToken
$credential = New-Object System.Management.Automation.PSCredential("impressora", $secureToken)
$headers = @{ Authorization = "Bearer $($credential.GetNetworkCredential().Password)" }
$log = Join-Path $PSScriptRoot "impressao.log"
function Print-Order($order, $selection) {
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add("SENSAÇÃO MIX")
  if($order.id -eq "TESTE"){$lines.Add("TESTE DE IMPRESSAO")}else{$lines.Add("PEDIDO #$($order.id)")}
  $lines.Add((Get-Date $order.createdAt -Format "dd/MM/yyyy HH:mm"))
  $lines.Add("----------------------------------------")
  $lines.Add($order.customer.name)
  if($order.customer.phone){$lines.Add("WhatsApp: $($order.customer.phone)")}
  $lines.Add($(if($order.fulfillment -eq "delivery"){"DELIVERY"}else{"RETIRADA"}))
  if($order.address){$lines.Add($order.address)}
  if($order.reference){$lines.Add("Ref.: $($order.reference)")}
  $lines.Add("----------------------------------------")
  foreach($item in $order.items){
    $lines.Add("$($item.qty)x $($item.name)")
    foreach($option in $item.options){$lines.Add("  + $option")}
  }
  $lines.Add("----------------------------------------")
  $lines.Add("PAGAMENTO: $($order.payment)")
  $lines.Add(("TOTAL: " + ([decimal]$order.total).ToString("C2",[Globalization.CultureInfo]::GetCultureInfo("pt-BR"))))
  if($order.note){$lines.Add("OBS: $($order.note)")}
  $lines.Add("----------------------------------------")
  $lines.Add("Obrigado pela preferência!")
  $document = New-Object System.Drawing.Printing.PrintDocument
  $document.PrinterSettings.PrinterName=$selection.printer_name
  if(-not $document.PrinterSettings.IsValid){throw "Impressora não encontrada: $($document.PrinterSettings.PrinterName)"}
  $document.DocumentName = "Sensacao Mix - pedido $($order.id)"
  $document.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  if($selection.layout -eq "thermal80"){
    $document.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(12,12,12,12)
    $paper = $document.PrinterSettings.PaperSizes | Where-Object { [Math]::Abs($_.Width - 315) -le 12 } | Select-Object -First 1
    if($paper){$document.DefaultPageSettings.PaperSize = $paper}
    else {$document.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize("Bobina 80 mm",315,1200)}
  }
  $cursor = @{line = 0}
  $font = New-Object System.Drawing.Font("Consolas",9)
  $document.add_PrintPage({
    param($sender,$event)
    $bounds = $event.MarginBounds
    $y = $bounds.Top
    while($cursor.line -lt $lines.Count){
      $line = $lines[$cursor.line]
      $height = [Math]::Ceiling($event.Graphics.MeasureString($line,$font,$bounds.Width).Height) + 3
      if($y + $height -gt $bounds.Bottom -and $y -gt $bounds.Top){break}
      $rect = New-Object System.Drawing.RectangleF($bounds.Left,$y,$bounds.Width,$height)
      $event.Graphics.DrawString($line,$font,[System.Drawing.Brushes]::Black,$rect)
      $y += $height
      $cursor.line++
    }
    $event.HasMorePages = $cursor.line -lt $lines.Count
  })
  try {$document.Print()} finally {$font.Dispose(); $document.Dispose()}
}
$receipt = Join-Path $PSScriptRoot "resultado-pendente.json"
$heartbeat = Join-Path $PSScriptRoot "conexao.txt"
function Send-Receipt {
  if(-not (Test-Path -LiteralPath $receipt)){return}
  $stored = Get-Content -LiteralPath $receipt -Raw
  try {
    Invoke-RestMethod -Method Post -Uri "$base/api/print/result" -Headers $headers -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($stored)) -TimeoutSec 20 | Out-Null
  } catch {
    if(-not $_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 409){throw}
    Add-Content -LiteralPath $log -Value "$(Get-Date -Format s) Resultado ja encerrado pelo site. Confira a fila no painel."
  }
  Remove-Item -LiteralPath $receipt
}
function Find-DefaultPrinter($names) {
  try {
    $printers = @(Get-CimInstance -ClassName Win32_Printer -OperationTimeoutSec 5 | Where-Object {
      $_.Name -in $names -and $_.PortName -notmatch '^(PORTPROMPT:|FILE:|NUL:)' -and
      ($_.PortName -match '^(USB|LPT|COM)\d+|^(IP_|WSD|TCP|\\\\)' -or $_.Network) -and
      $_.DriverName -notmatch 'PDF|XPS Document Writer|OneNote|Fax|Document Image Writer'
    })
  } catch { return }
  $thermal = 'POS[\s_-]*80|(?:^|\W)(?:XP|Xprinter|Gprinter|RP)[\s_-]*80|80\s*mm'
  $thermalPrinters = @($printers | Where-Object { "$($_.Name) $($_.DriverName)" -match $thermal })
  $picked = $thermalPrinters | Where-Object Default | Select-Object -First 1
  if(-not $picked -and $thermalPrinters.Count -eq 1){$picked = $thermalPrinters[0]}
  if(-not $picked){$picked = $printers | Where-Object Default | Select-Object -First 1}
  if(-not $picked -and $printers.Count -eq 1){$picked = $printers[0]}
  if($picked){
    $layout = if ("$($picked.Name) $($picked.DriverName)" -match $thermal) {"thermal80"} else {"driver"}
    return @{name=$picked.Name;layout=$layout}
  }
}
$selection = $null
$nextReport = [datetime]::MinValue
while($true){
  try {
    if([datetime]::UtcNow -ge $nextReport){
      $device = @{ id = $cfg.deviceId; label = $env:COMPUTERNAME; names = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters); version = 3 }
      if(-not $selection -and $device.names.Count){$device.preferred = Find-DefaultPrinter $device.names}
      $selection = $null
      $state = Invoke-RestMethod -Method Post -Uri "$base/api/print/device" -Headers $headers -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes(($device | ConvertTo-Json -Compress))) -TimeoutSec 20
      $selection = $state.selection
      Set-Content -LiteralPath $heartbeat -Value ([datetime]::UtcNow.ToString("o")) -Encoding UTF8
      $nextReport = [datetime]::UtcNow.AddSeconds(15)
    }
    Send-Receipt
    if(-not $selection){Start-Sleep -Seconds 4; continue}
    $deviceBody = @{deviceId=$cfg.deviceId} | ConvertTo-Json -Compress
    $work = Invoke-RestMethod -Method Post -Uri "$base/api/print/next" -Headers $headers -ContentType "application/json" -Body $deviceBody -TimeoutSec 20
    if($work.job){
      $job = $work.job
      $outcome = @{id=$job.id;claim=$job.claim;deviceId=$cfg.deviceId;state="sent"}
      try {
        for($copy=1; $copy -le [int]$job.copies; $copy++){
          Print-Order $job.ticket $job.selection
        }
      } catch {
        $outcome.state = "failed"
        $message = $_.Exception.Message
        $outcome.error = "Falha na via ${copy}. Confira as vias ja enviadas. " + $message.Substring(0,[Math]::Min(230,$message.Length))
        Add-Content -LiteralPath $log -Value "$(Get-Date -Format s) $($job.id): $message"
      }
      $encoded = $outcome | ConvertTo-Json -Compress
      $temporaryReceipt = "$receipt.tmp"
      Set-Content -LiteralPath $temporaryReceipt -Value $encoded -Encoding UTF8
      Move-Item -LiteralPath $temporaryReceipt -Destination $receipt -Force
      Send-Receipt
    }
  } catch { Add-Content -LiteralPath $log -Value "$(Get-Date -Format s) API/impressora: $($_.Exception.Message)" }
  Start-Sleep -Seconds 4
}
'@
$tray = @'
param(
  [Parameter(Mandatory=$true)][string]$AgentPath,
  [Parameter(Mandatory=$true)][string]$ConfigPath
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$panelUrl = $cfg.apiUrl.TrimEnd('/') + "/painel#printing"
$heartbeat = Join-Path $PSScriptRoot "conexao.txt"
$startTime = [datetime]::UtcNow
$trayIcon = New-Object System.Windows.Forms.NotifyIcon
$trayIcon.Icon = [System.Drawing.SystemIcons]::Application
$trayIcon.Text = "Sensacao Mix - iniciando impressao"
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$status = $menu.Items.Add("Conectando ao site...")
$status.Enabled = $false
$panel = $menu.Items.Add("Abrir painel de impressao")
$panel.add_Click({ Start-Process $panelUrl })
$trayIcon.ContextMenuStrip = $menu
$trayIcon.add_DoubleClick({ Start-Process $panelUrl })
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 3000
$worker = [PowerShell]::Create()
try {
  $null = $worker.AddCommand($AgentPath).AddParameter("ConfigPath",$ConfigPath)
  $running = $worker.BeginInvoke()
  $timer.add_Tick({
    if($running.IsCompleted){
      [System.Windows.Forms.Application]::ExitThread()
      return
    }
    $signal = Get-Item -LiteralPath $heartbeat -ErrorAction SilentlyContinue
    $connected = $signal -and $signal.LastWriteTimeUtc -ge $startTime -and
      ([datetime]::UtcNow - $signal.LastWriteTimeUtc).TotalSeconds -lt 90
    $status.Text = if($connected){"Agente conectado ao site"}else{"Aguardando conexao com o site"}
    $trayIcon.Text = "Sensacao Mix - " + $status.Text
  })
  $trayIcon.Visible = $true
  $timer.Start()
  [System.Windows.Forms.Application]::Run()
  if($running.IsCompleted){
    $null = $worker.EndInvoke($running)
    throw "O agente de impressao foi encerrado."
  }
} finally {
  $timer.Dispose()
  $trayIcon.Visible = $false
  $trayIcon.Dispose()
  $menu.Dispose()
  $worker.Dispose()
}
'@
$taskName = "Sensacao Mix - Impressora de pedidos"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument ('-NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$trayPath+'" -AgentPath "'+$agentPath+'" -ConfigPath "'+$configPath+'"')
$account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$logonTrigger = New-ScheduledTaskTrigger -AtLogOn -User $account
$watchdog = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 2)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
if((Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue).State -eq "Running"){
  Stop-ScheduledTask -TaskName $taskName
}
Set-Content -LiteralPath $agentPath -Value $agent -Encoding UTF8
Set-Content -LiteralPath $trayPath -Value $tray -Encoding UTF8
[ordered]@{apiUrl=$base;protectedToken=($PrinterToken | ConvertFrom-SecureString);deviceId=$deviceId} | ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding UTF8
$startedAt = [datetime]::UtcNow
Register-ScheduledTask -TaskName $taskName -Principal $principal -Action $action -Trigger @($logonTrigger,$watchdog) -Settings $settings -Description "Imprime os pedidos da Sensacao Mix mesmo com o navegador fechado." -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
for($attempt=0; $attempt -lt 12; $attempt++){
  Start-Sleep -Seconds 1
  $heartbeat = Get-Item -LiteralPath $heartbeatPath -ErrorAction SilentlyContinue
  if($heartbeat -and $heartbeat.LastWriteTimeUtc -ge $startedAt){
    Write-Host "Conexao confirmada. Procure Sensacao Mix nos icones perto do relogio." -ForegroundColor Green
    return
  }
}
Write-Host "Tarefa instalada. Confira em Impressao no painel se o computador aparece online." -ForegroundColor Yellow
