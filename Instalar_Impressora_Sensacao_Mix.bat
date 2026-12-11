@echo off
setlocal
title Instalar impressora - Sensacao Mix
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $installer=Join-Path ([IO.Path]::GetTempPath()) ('SensacaoMixPrinter-'+[guid]::NewGuid()+'.ps1'); try { Write-Host 'Baixando o instalador da Sensacao Mix...'; Invoke-WebRequest -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 30 -Uri 'https://sensa-o-mix.ultranetinformatica17.workers.dev/instalar-impressao.ps1' -OutFile $installer; if(-not (Select-String -LiteralPath $installer -SimpleMatch 'Sensacao Mix - Impressora de pedidos' -Quiet)){throw 'O site nao retornou o instalador. Baixe o arquivo novamente pelo painel.'}; & $installer } catch { Write-Host $_.Exception.Message -ForegroundColor Red; exit 1 } finally { Remove-Item -LiteralPath $installer -ErrorAction SilentlyContinue }"
if errorlevel 1 (
  echo Nao foi possivel concluir a instalacao.
  pause
  exit /b 1
)
echo.
echo Instalacao concluida. Procure o icone da Sensacao Mix perto do relogio.
pause
