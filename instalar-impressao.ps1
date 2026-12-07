param(
  [string]$ApiUrl = "https://sensa-o-mix.ultranetinformatica17.workers.dev",
  [securestring]$PrinterToken
)
$ErrorActionPreference = "Stop"
if(-not $PrinterToken){$PrinterToken = Read-Host "Informe o PRINTER_TOKEN do Cloudflare" -AsSecureString}
if($PrinterToken.Length -eq 0){throw "O token precisa ser informado."}
if(([uri]$ApiUrl).Scheme -ne "https"){throw "Use o endereco HTTPS do site."}
$root = Join-Path $env:LOCALAPPDATA "SensacaoMixPrinter"
New-Item -ItemType Directory -Force -Path $root | Out-Null
$agentPath = Join-Path $root "agente.ps1"
$configPath = Join-Path $root "config.json"
$deviceId = [guid]::NewGuid().ToString()
if(Test-Path -LiteralPath $configPath){
  $previous = Get-Content -LiteralPath $configPath -Raw | ConvertFrom-Json
  if($previous.deviceId){$deviceId = $previous.deviceId}
}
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
$selection = $null
$nextReport = [datetime]::MinValue
while($true){
  try {
    if([datetime]::UtcNow -ge $nextReport){
      $device = @{ id = $cfg.deviceId; label = $env:COMPUTERNAME; names = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters); version = 2 }
      $selection = $null
      $state = Invoke-RestMethod -Method Post -Uri "$base/api/print/device" -Headers $headers -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes(($device | ConvertTo-Json -Compress))) -TimeoutSec 20
      $selection = $state.selection
      $nextReport = [datetime]::UtcNow.AddSeconds(15)
    }
    if(-not $selection){Start-Sleep -Seconds 4; continue}
    if(Test-Path -LiteralPath $receipt){
      $stored = Get-Content -LiteralPath $receipt -Raw
      Invoke-RestMethod -Method Post -Uri "$base/api/print/result" -Headers $headers -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($stored)) -TimeoutSec 20 | Out-Null
      Remove-Item -LiteralPath $receipt
    }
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
      Set-Content -LiteralPath $receipt -Value $encoded -Encoding UTF8
      Invoke-RestMethod -Method Post -Uri "$base/api/print/result" -Headers $headers -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($encoded)) -TimeoutSec 20 | Out-Null
      Remove-Item -LiteralPath $receipt
    }
  } catch { Add-Content -LiteralPath $log -Value "$(Get-Date -Format s) API/impressora: $($_.Exception.Message)" }
  Start-Sleep -Seconds 4
}
'@
Set-Content -LiteralPath $agentPath -Value $agent -Encoding UTF8
[ordered]@{apiUrl=$ApiUrl.TrimEnd('/');protectedToken=($PrinterToken | ConvertFrom-SecureString);deviceId=$deviceId} | ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding UTF8
$taskName = "Sensacao Mix - Impressora de pedidos"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$agentPath+'" -ConfigPath "'+$configPath+'"')
$account = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $account
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable
if(Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue){Stop-ScheduledTask -TaskName $taskName}
Register-ScheduledTask -TaskName $taskName -User $account -Action $action -Trigger $trigger -Settings $settings -Description "Imprime os pedidos da Sensacao Mix na impressora selecionada no painel." -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Host "Agente iniciado. Abra o painel da loja e selecione a impressora."
