# Run without WPF, a browser, a network, or a saved session.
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
        $Answers.Add(@{ Pause = $false; Value = '' })
        Assert-Desktop ((Read-SetupPrompt (Get-SetupText 'instance') -Default 'my-studio') -ceq 'my-studio') 'Default instance'
        Assert-Desktop ($Events.Take().Mode -eq 'text' -and $Events.Take().Phase -eq 1) 'Profile phase'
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
        Assert-Desktop ($confirm.Mode -eq 'confirm' -and -not $confirm.Default) 'No prefilled hostname'
        $Answers.Add(@{ Pause = $true; Value = '' })
        try { [void](Read-SetupPrompt 'fixture'); throw 'Pause did not interrupt the engine' }
        catch [OperationCanceledException] { }
    } finally { $Events.Dispose(); $Answers.Dispose() }
}
'Desktop bridge checks passed'
