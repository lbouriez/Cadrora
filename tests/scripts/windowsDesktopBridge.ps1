# Run without WPF, browser calls, provider access or real installation data.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path (Split-Path $PSScriptRoot)
. (Join-Path $root 'scripts/setup/windows.ps1')
function Assert-Desktop([bool]$Condition, [string]$Message) { if (-not $Condition) { throw $Message } }
foreach ($language in 'fr','en') {
    $script:SetupText = Get-Content -LiteralPath (Join-Path $root "scripts/setup/messages.$language.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    $Labels = Get-Content -LiteralPath (Join-Path $root "scripts/setup/desktop/$language.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    $Options = @{ Diagnose = $false }
    $Events = [Collections.Concurrent.BlockingCollection[object]]::new()
    $Answers = [Collections.Concurrent.BlockingCollection[object]]::new()
    . (Join-Path $root 'scripts/setup/desktop/bridge.ps1')
    try {
        foreach ($key in 'githubCheckoutRequired','stateInvalid','githubPermissions') {
            $known = Get-SetupText $key
            Assert-Desktop ((Get-SetupFailureMessage ([Exception]::new($known))) -ceq $known) "Hidden installer error $key"
            Assert-Desktop ((Get-SetupFailureMessage ([Exception]::new("$known fixture-value"))) -ceq $Labels.fallback) 'Raw exception reached history'
        }
        $Answers.Add(@{ Pause = $false; Value = '' })
        Assert-Desktop ((Read-SetupPrompt (Get-SetupText 'instance') -Default 'my-studio') -ceq 'my-studio') 'Default instance'
        Assert-Desktop ($Events.Take().Mode -eq 'text' -and $Events.Count -eq 0) 'Instance phase'
        Write-SetupBlock (Get-SetupText 'profileChoose')
        Assert-Desktop ($Events.Take().Phase -eq 1 -and $Events.Take().Phase -eq 1) 'Profile phase'
        $private = ConvertTo-SecureString 'fixture-value' -AsPlainText -Force
        $Answers.Add(@{ Pause = $false; Value = $private })
        $value = Read-SetupPrompt (Get-SetupText 'token') -AsSecureString
        $secret = $Events.Take()
        Assert-Desktop ($value -is [Security.SecureString] -and $secret.Mode -eq 'secret' -and -not $secret.Default) 'Private prompt'
        Assert-Desktop (($secret | ConvertTo-Json) -notmatch 'fixture-value') 'No private output'
        $value.Dispose()
        foreach ($pair in @(@('profileChoose',2),@('tokenRecoveryAction',2),@('retryKeysAction',5),@('retryAction',4),@('githubRunRecovery',3))) {
            Write-SetupBlock (Get-SetupText $pair[0])
            if ($pair[0] -eq 'profileChoose') { Write-SetupText '2. Studio test [test] studio.example' }
            $Answers.Add(@{ Pause = $false; Value = '1' })
            $choice = Read-SetupPrompt (Get-SetupText 'recoveryChoice') -Default '1'
            $menu = @($Events.ToArray())[-1]
            Assert-Desktop ($menu.Mode -eq 'choices' -and $menu.Choices.Count -eq $pair[1] -and $choice -eq '1') "Menu $($pair[0])"
        }
        $script:SetupResourcePlan = 'target:free:create:false'
        $Answers.Add(@{ Pause = $false; Value = '' })
        Assert-Desktop (-not (Confirm-SetupPublication 'demo.example' 'account' 'studio')) 'No default approval'
        $confirm = @($Events.ToArray())[-1]
        Assert-Desktop ($confirm.Mode -eq 'confirm' -and -not $confirm.Default -and $confirm.ConfirmHost -ceq 'demo.example') 'No prefilled hostname'
        $Answers.Add(@{ Pause = $false; Value = 'other.example' })
        Assert-Desktop (-not (Confirm-SetupPublication 'demo.example' 'account' 'studio')) 'Wrong hostname accepted'
        $Answers.Add(@{ Pause = $false; Value = 'demo.example' })
        Assert-Desktop (Confirm-SetupPublication 'demo.example' 'account' 'studio') 'Matching hostname rejected'
        foreach ($key in 'widgetToken','turnstile') {
            $Answers.Add(@{ Pause = $false; Value = (ConvertTo-SecureString 'fixture-value' -AsPlainText -Force) })
            $private = Read-SetupPrompt (Get-SetupText $key) -AsSecureString
            $private.Dispose()
            Assert-Desktop (@($Events.ToArray())[-1].Mode -eq 'secret') "Unmasked $key"
        }
        Assert-Desktop (($Events.ToArray() | ConvertTo-Json -Depth 5) -notmatch 'fixture-value') 'Private history'
        $Answers.Add(@{ Pause = $true; Value = '' })
        try { [void](Read-SetupPrompt 'fixture'); throw 'Pause did not interrupt the engine' }
        catch [OperationCanceledException] { }
    } finally { $Events.Dispose(); $Answers.Dispose() }
}
# Drive the real pause and resume path, including on hosts without WPF.
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('cadrora-desktop-' + [guid]::NewGuid().ToString('N'))
$directory = Join-Path $fixture '.artifacts/instances/my-studio'
$originalOS = $env:OS
$Events = [Collections.Concurrent.BlockingCollection[object]]::new()
$Answers = [Collections.Concurrent.BlockingCollection[object]]::new()
function Protect-SetupDirectory { param($Path) New-Item -ItemType Directory -Path $Path -Force | Out-Null }
function Find-SetupNode { return 'fixture' }
function Test-SetupProfileTarget { return $true }
function Open-SetupPage { }
function Invoke-SetupGitHubHelper { throw 'Unexpected GitHub command' }
function Invoke-SetupCommand { throw 'Unexpected native command' }
function Invoke-SetupCloudflareRead { throw 'Unexpected provider call' }
try {
    $env:OS = 'Windows_NT'
    New-Item -ItemType Directory -Path (Join-Path $fixture 'sites') -Force | Out-Null
    New-Item -ItemType Directory -Path (Join-Path $fixture 'scripts/setup') -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $root 'package.json') $fixture
    Copy-Item -LiteralPath (Join-Path $root 'scripts/setup/messages.en.json') (Join-Path $fixture 'scripts/setup')
    foreach ($first in $true,$false) {
        $Answers.Add(@{ Pause = $false; Value = 'my-studio' })
        if ($first) { $Answers.Add(@{ Pause = $false; Value = 'photos.example.com' }) }
        $Answers.Add(@{ Pause = $true; Value = '' })
        try { Invoke-CadroraSetup -Root $fixture -Language en -PublishFromPC:$first; throw 'Expected a pause' }
        catch [OperationCanceledException] { }
        $saved = Get-Content -LiteralPath (Join-Path $directory 'progress.json') -Raw -Encoding UTF8 | ConvertFrom-Json
        Assert-Desktop ($saved.steps.account.status -eq 'stopped' -and $saved.steps.hostname.status -eq 'completed') 'Pause lost the checkpoint'
        Assert-Desktop ($saved.publishFromPC -and $Answers.Count -eq 0) 'Lost PC publication mode'
    }
    $script:SetupSession = @{ State = @{ answers = @{ profile = 'saved' }; publication = @{} } }
    Assert-Desktop (Resolve-SetupGitHubMode $directory $false) 'GitHub resume changed publication mode'
    try { [void](Resolve-SetupGitHubMode $directory $true); throw 'GitHub profile switched to PC publication' }
    catch { Assert-Desktop ($_.Exception.Message -eq (Get-SetupText 'githubTargetChanged')) 'Missing mode guard' }
} finally {
    $env:OS = $originalOS
    $script:SetupSession = $null
    $Events.Dispose()
    $Answers.Dispose()
    Remove-Item -LiteralPath $fixture -Recurse -Force
}
'Desktop bridge checks passed'
