param(
  [Parameter(Mandatory=$true)][string]$ApiUrl,
  [Parameter(Mandatory=$true)][string]$PrinterToken,
  [string]$PrinterName = ""
)
$ErrorActionPreference = "Stop"
$root = Join-Path $env:LOCALAPPDATA "SensacaoMixPrinter"
New-Item -ItemType Directory -Force -Path $root | Out-Null
$agentPath = Join-Path $root "agente.ps1"
$configPath = Join-Path $root "config.json"
$agent = @'
param([Parameter(Mandatory=$true)][string]$ConfigPath)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing
$cfg = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
$base = $cfg.apiUrl.TrimEnd("/")
$headers = @{ Authorization = "Bearer $($cfg.printerToken)" }
$log = Join-Path $PSScriptRoot "impressao.log"
function Print-Order($order) {
  $lines = New-Object System.Collections.Generic.List[string]
  $lines.Add("SENSAÇÃO MIX")
  $lines.Add("PEDIDO #$($order.id)")
  $lines.Add((Get-Date $order.createdAt -Format "dd/MM/yyyy HH:mm"))
  $lines.Add("----------------------------------------")
  $lines.Add($order.customer.name)
  $lines.Add("WhatsApp: $($order.customer.phone)")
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
  if($cfg.printerName){$document.PrinterSettings.PrinterName=$cfg.printerName}
  if(-not $document.PrinterSettings.IsValid){throw "Impressora não encontrada: $($document.PrinterSettings.PrinterName)"}
  $document.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(8,8,8,8)
  $document.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize("Bobina 80 mm",315,1200)
  $document.add_PrintPage({
    param($sender,$event)
    $font=New-Object System.Drawing.Font("Consolas",9)
    $bold=New-Object System.Drawing.Font("Consolas",11,[System.Drawing.FontStyle]::Bold)
    $y=[single]4
    foreach($line in $lines){
      $useFont=$font
      if($line -eq "SENSAÇÃO MIX" -or $line -like "TOTAL:*"){$useFont=$bold}
      $rect=New-Object System.Drawing.RectangleF(3,$y,$event.MarginBounds.Width,80)
      $event.Graphics.DrawString([string]$line,$useFont,[System.Drawing.Brushes]::Black,$rect)
      $y += [Math]::Ceiling($useFont.GetHeight($event.Graphics))+3
    }
    $event.HasMorePages=$false
  })
  $document.Print()
}
while($true){
  try {
    $orders=Invoke-RestMethod -Uri "$base/api/print/orders" -Headers $headers -TimeoutSec 20
    foreach($order in $orders){
      try {
        Print-Order $order
        Invoke-RestMethod -Method Post -Uri "$base/api/print/ack" -Headers $headers -ContentType "application/json" -Body (@{id=$order.id}|ConvertTo-Json) -TimeoutSec 20 | Out-Null
      } catch { Add-Content -LiteralPath $log -Value "$(Get-Date -Format s) Pedido $($order.id): $($_.Exception.Message)" }
    }
  } catch { Add-Content -LiteralPath $log -Value "$(Get-Date -Format s) API/impressora: $($_.Exception.Message)" }
  Start-Sleep -Seconds 4
}
'@
Set-Content -LiteralPath $agentPath -Value $agent -Encoding UTF8
[ordered]@{apiUrl=$ApiUrl.TrimEnd('/');printerToken=$PrinterToken;printerName=$PrinterName} | ConvertTo-Json | Set-Content -LiteralPath $configPath -Encoding UTF8
$taskName = "Sensacao Mix - Impressora de pedidos"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+$agentPath+'" -ConfigPath "'+$configPath+'"')
$trigger = New-ScheduledTaskTrigger -AtLogOn
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Description "Imprime os pedidos da Sensação Mix na impressora padrão POS 80." -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Host "Agente iniciado. Impressora: $(if($PrinterName){$PrinterName}else{'padrão do Windows'})."
