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
    # Display only failures produced by the installer's translated messages.
    $message = $_.Exception.Message
    $known = $false
    $github = Get-Content -LiteralPath (Join-Path $Root ('scripts/setup/messages.github.' + $Options.Language + '.json')) -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($catalog in @($script:SetupText, $github)) {
        foreach ($entry in $catalog.PSObject.Properties) {
            $prefix = ([string]$entry.Value -split '\{[0-9]+\}')[0]
            if ($prefix.Length -gt 8 -and $message.StartsWith($prefix)) { $known = $true; break }
        }
    }
    if ($known) { Send-SetupCard $message 'Yellow' }
    else { Send-SetupCard $Labels.fallback 'Yellow' }
}
$Events.Add(@{ Kind = 'Finish'; Result = $result })
