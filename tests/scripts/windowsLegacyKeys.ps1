# Offline orchestration through the first replacement prompt, with synthetic keys.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path (Split-Path $PSScriptRoot)
. (Join-Path $root 'scripts/setup/windows.ps1')
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('cadrora-legacy-' + [guid]::NewGuid().ToString('N'))
$directory = Join-Path $fixture '.artifacts/instances/luna'
$script:calls = New-Object 'System.Collections.Generic.List[string]'
function Protect-SetupDirectory { param($Path) New-Item -ItemType Directory -Path $Path -Force | Out-Null }
function Test-SetupProfileTarget { return $true }
function Find-SetupNode { return 'offline-node' }
function Confirm-SetupGitHubProfile { return $true }
function Confirm-SetupGitHubRepository { return $true }
function Read-SetupValue { return 'luna' }
function Write-Host { param($Object, $ForegroundColor) if ($Object -match 'expired-fixture|widget-fixture') { throw 'Private output' } }
function Restore-SetupPrivateValue {
    param($Name)
    if ($Name -eq 'token') { return ConvertTo-SecureString 'expired-fixture' -AsPlainText -Force }
    return ConvertTo-SecureString 'widget-fixture' -AsPlainText -Force
}
function Invoke-SetupGitHubHelper {
    param($Root, $Node, $Action, $Request)
    if ($Action -cne 'settings' -or $Request.environment -ne 'luna-production' -or
        $env:CLOUDFLARE_API_TOKEN -cne 'expired-fixture' -or $env:TURNSTILE_SECRET_KEY -cne 'widget-fixture') {
        throw 'Unexpected GitHub action or credentials'
    }
    $script:calls.Add('metadata')
    if ($script:drift) { throw 'githubSecretsChanged' }
    return @{ changed = $false }
}
function Invoke-SetupCloudflareRead {
    $script:calls.Add('expired')
    return @{ ok = $false; message = 'tokenRejected' }
}
function Read-SetupPrompt { return '1' }
function Read-SetupToken {
    if ($env:CLOUDFLARE_API_TOKEN -eq 'expired-fixture' -or $env:TURNSTILE_SECRET_KEY -eq 'widget-fixture') { throw 'Private environment retained' }
    $script:calls.Add('replacement')
    return $false
}
try {
    foreach ($folder in @('scripts/setup', 'sites')) { New-Item -ItemType Directory -Path (Join-Path $fixture $folder) -Force | Out-Null }
    Copy-Item (Join-Path $root 'package.json') $fixture
    Copy-Item (Join-Path $root 'scripts/setup/messages.*.json') (Join-Path $fixture 'scripts/setup')
    Start-SetupSession $directory 'luna'
    Set-SetupAnswer 'hostname' 'photos.example.org'
    Set-SetupAnswer 'accountId' ('a' * 32)
    Set-SetupAnswer 'siteKey' 'public-widget'
    Set-SetupAnswer 'githubRepository' 'owner/Cadrora'
    Set-SetupAnswer 'githubBranch' 'main'
    Set-SetupAnswer 'githubEnvironment' 'luna-production'
    Set-SetupAnswer 'profile' 'luna'
    Set-SetupStep 'domain-guide' 'completed' 'user-confirmed'
    Write-SetupJson (Join-Path $directory 'github-state.json') @{ secretSignature = ('b' * 64); pushedCommit = ('c' * 40) }
    Stop-SetupSession
    $script:drift = $false
    Invoke-CadroraSetup -Root $fixture -Language en -ReplaceToken
    if (($script:calls -join ',') -ne 'metadata,replacement') { throw 'Replacement happened before legacy migration' }
    $script:calls.Clear()
    Invoke-CadroraSetup -Root $fixture -Language fr
    if (($script:calls -join ',') -ne 'metadata,expired,replacement') { throw 'Expiry recovery skipped migration' }
    $script:calls.Clear()
    $script:drift = $true
    try { Invoke-CadroraSetup -Root $fixture -Language en -ReplaceToken; throw 'Accepted secret drift' }
    catch { if ($_.Exception.Message -ne 'githubSecretsChanged') { throw } }
    if (($script:calls -join ',') -ne 'metadata') { throw 'Prompted after secret drift' }
    Write-Output 'Legacy key checks passed'
} finally {
    Stop-SetupSession
    if (Test-Path -LiteralPath $fixture) { Remove-Item -LiteralPath $fixture -Recurse -Force }
}
