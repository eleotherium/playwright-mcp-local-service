<#
.SYNOPSIS
  Força a instalação da Playwright Extension em TODOS os perfis do Chrome via política (HKLM).

.DESCRIPTION
  Adiciona a extensão oficial "Playwright Extension" (mmlmfjhmonkocbjadbfplnigmagldckm) no próximo
  slot livre de HKLM\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist, sem mexer em
  entradas que já existam (outras extensões forçadas continuam lá). Idempotente: se já estiver
  na lista, não faz nada.

  Se autoeleva via UAC (HKLM exige admin). HKCU\...\Policies NÃO serve: o Tamper Protection do
  Windows Defender bloqueia escrita lá, e não se deve contornar isso.

  Depois de rodar, o Chrome só relê a política quando TODOS os processos chrome.exe morrem
  (fechar as janelas não basta, ele continua em segundo plano). Use -RestartChrome ou rode:
    Stop-Process -Name chrome -Force

.PARAMETER Remove
  Remove a extensão da lista de instalação forçada (desfaz a instalação em todos os perfis).

.PARAMETER RestartChrome
  Mata todos os chrome.exe ao final para a política entrar em vigor. Abas abertas são restauradas
  pelo Chrome na próxima abertura, mas trabalho não salvo em formulários se perde.
#>
param(
  [switch]$Remove,
  [switch]$RestartChrome
)

$ErrorActionPreference = 'Stop'
$ExtId = 'mmlmfjhmonkocbjadbfplnigmagldckm'
$Entry = "$ExtId;https://clients2.google.com/service/update2/crx"
$Key   = 'HKLM:\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist'
$Log   = Join-Path $env:TEMP 'playwright-policy.log'

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
  # Reabre este mesmo script elevado e mostra o resultado aqui quando terminar.
  if (Test-Path $Log) { Remove-Item $Log -Force }
  $argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
  if ($Remove) { $argList += '-Remove' }
  if ($RestartChrome) { $argList += '-RestartChrome' }
  Write-Host 'Pedindo elevação (UAC) para gravar em HKLM...'
  try {
    Start-Process powershell.exe -Verb RunAs -ArgumentList $argList -Wait
  } catch {
    Write-Host 'Elevação cancelada. Nada foi alterado.'
    exit 1
  }
  if (Test-Path $Log) { Get-Content $Log } else { Write-Host 'O processo elevado não deixou log (cancelado?).' }
  exit 0
}

function Out-Log([string]$msg) { Write-Host $msg; Add-Content -Path $Log -Value $msg -Encoding UTF8 }

if (-not (Test-Path $Key)) { New-Item -Path $Key -Force | Out-Null }

$slots = (Get-ItemProperty -Path $Key).PSObject.Properties | Where-Object { $_.Name -match '^\d+$' }
$hits  = @($slots | Where-Object { "$($_.Value)" -like "$ExtId*" })

if ($Remove) {
  if ($hits.Count -eq 0) { Out-Log 'A Playwright Extension não estava na política. Nada a remover.' }
  foreach ($h in $hits) {
    Remove-ItemProperty -Path $Key -Name $h.Name
    Out-Log "Removida do slot $($h.Name)."
  }
} elseif ($hits.Count -gt 0) {
  Out-Log "Já estava na política (slot $($hits[0].Name)). Nada alterado."
} else {
  $used = @($slots | ForEach-Object { [int]$_.Name })
  $next = 1
  while ($used -contains $next) { $next++ }
  New-ItemProperty -Path $Key -Name "$next" -Value $Entry -PropertyType String -Force | Out-Null
  Out-Log "Playwright Extension adicionada no slot $next."
}

Out-Log ''
Out-Log 'Estado atual de ExtensionInstallForcelist:'
(Get-ItemProperty -Path $Key).PSObject.Properties |
  Where-Object { $_.Name -match '^\d+$' } |
  ForEach-Object { Out-Log "  $($_.Name) = $($_.Value)" }

if ($RestartChrome) {
  Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force
  Out-Log ''
  Out-Log 'Todos os chrome.exe foram encerrados. Abra o Chrome de novo para a política valer.'
} else {
  Out-Log ''
  Out-Log 'Para valer: feche o Chrome por completo (Stop-Process -Name chrome -Force) e abra de novo.'
}
