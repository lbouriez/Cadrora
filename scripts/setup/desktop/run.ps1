#requires -Version 5.1
param([string]$Root, [hashtable]$Options, $Events, $Answers)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Set-Location -LiteralPath $Root
$Labels = Get-Content -LiteralPath (Join-Path $PSScriptRoot ($Options.Language + '.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
. (Join-Path $Root 'scripts/setup/windows.ps1')
. (Join-Path $PSScriptRoot 'bridge.ps1')
try {
    Invoke-CadroraSetup -Root $Root @Options | Out-Null
    $result = if ($Options.Diagnose) { 'checked' } elseif ($script:Installed) { 'ready' } else { 'stopped' }
} catch [OperationCanceledException] {
    $result = 'stopped'
} catch {
    $result = 'error'
    Send-SetupCard (Get-SetupFailureMessage $_.Exception) 'Yellow'
}
$Events.Add(@{ Kind = 'Finish'; Result = $result })
