# Overrides the console view only in the setup runspace. The caller owns all WPF controls.
$script:SetupDesktopText = $Labels.guidance
$script:Phase = 0
$script:Menu = [ordered]@{}
$script:GitHubLogin = $false
$script:Installed = $false

function Get-SetupFailureMessage {
    param([Exception]$Exception)
    # Untranslated errors may contain native command output or request data.
    # A familiar prefix alone is not proof that a message came from setup.
    if ($Exception.Data['CadroraFormattedMessage'] -eq $true) { return $Exception.Message }
    $github = Get-Content -LiteralPath (Join-Path $PSScriptRoot "../messages.github.$($script:SetupText.languageCode).json") -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($catalog in @($script:SetupText, $github, $Labels.guidance)) {
        foreach ($entry in $catalog.PSObject.Properties) {
            if ($Exception.Message -ceq $entry.Value) { return $entry.Value }
        }
    }
    return $Labels.fallback
}

function Send-SetupCard {
    param([string]$Text, [string]$Tone = 'Gray', [bool]$Heading = $false)
    $Events.Add(@{ Kind = 'Card'; Text = $Text.Trim(); Tone = $Tone; Heading = $Heading; Phase = $script:Phase })
}

$script:SetupProgressObserver = {
    param([string]$Name)
    $script:Phase = switch -Regex ($Name) {
        '^github-repository$' { 1; break }
        '^(account|hostname|token|r2|turnstile|domain.*)$' { 2; break }
        '^(first-login|website)$' { 4; break }
        default { 3 }
    }
    $Events.Add(@{ Kind = 'Phase'; Phase = $script:Phase })
}

function Write-SetupAddress {
    param([string]$Url)
    Send-SetupCard $Url
}

function Write-SetupText {
    param([string]$Text, [ConsoleColor]$Color = 'Gray')
    # Profile labels may contain arbitrary text. Only the engine's numbered prefix selects a profile.
    if ($script:Menu.Count -and $Text -match '^(\d+)\. (.+)$') {
        $script:Menu[$Matches[1]] = $Matches[2]
        return
    }
    if ($Text -ne (Get-SetupText 'paused')) { Send-SetupCard $Text $Color }
}

function Write-SetupBlock {
    param([string]$Text, [ConsoleColor]$Accent = 'Cyan')
    if ($Text -eq (Get-SetupText 'profileChoose') -or $Text -eq (Get-SetupText 'githubTools')) {
        & $script:SetupProgressObserver 'github-repository'
    }
    if ($Text.StartsWith((Get-SetupText 'title')) -and -not $Options.Diagnose) { return }
    $script:Menu = [ordered]@{}
    $script:GitHubLogin = $Text -eq (Get-SetupText 'githubLogin')
    foreach ($key in 'profileChoose','githubRunRecovery','tokenRecoveryAction','retryKeysAction','retryAction') {
        if ($Text -eq (Get-SetupText $key)) {
            $lines = foreach ($line in ($Text -split '\r?\n')) {
                if ($line -match '^(\d+)\. (.+)$') { $script:Menu[$Matches[1]] = $Matches[2] }
                elseif ($key -in 'profileChoose','githubRunRecovery') { $line }
            }
            $Text = ($lines -join [Environment]::NewLine).Trim()
            break
        }
    }
    if ($Accent -eq 'Green') { $script:Installed = $true }
    if ($Text) { Send-SetupCard $Text $Accent $true }
}

function Write-SetupNotice {
    param([string]$Text, [string]$Kind = 'Info')
    $color = switch ($Kind) { 'Success' { 'Green' } 'Warning' { 'Yellow' } default { 'Gray' } }
    Send-SetupCard $Text $color
}

function Invoke-SetupGitHubLogin {
    # gh needs a real console for its device code and Enter key. Do not capture that code.
    Send-SetupCard $Labels.github 'Cyan' $true
    $login = Start-Process -FilePath $env:CADRORA_GH_EXE -ArgumentList @(
        'auth','login','--hostname','github.com','--git-protocol','https','--web','--scopes','repo,workflow'
    ) -WindowStyle Normal -PassThru -ErrorAction Stop
    # Start-Process -Wait also waits for descendants, including a newly opened browser.
    try { $login.WaitForExit() } finally { $login.Dispose() }
}

function Read-SetupPrompt {
    param([string]$Text, [string]$Default = '', [string]$DefaultLabel = '', [switch]$AsSecureString, [string]$ConfirmHost = '')
    $prompt = @{ Kind = 'Prompt'; Text = ($Text -split '\r?\n')[0]; Default = $Default; Phase = $script:Phase
        Mode = 'text'; Choices = [ordered]@{}; Submit = $Labels.next }
    $choices = $prompt.Choices
    if ($ConfirmHost) {
        $prompt.ConfirmHost = $ConfirmHost
        $prompt.Mode = 'confirm'
        $prompt.Default = ''
        $prompt.Submit = $Labels.publish
        $prompt.Phase = 3
    } elseif ($AsSecureString) {
        $prompt.Mode = 'secret'
        $prompt.Default = ''
        if ($Text -eq (Get-SetupText 'token')) { $choices['open'] = $Labels.open }
    } elseif ($Text -eq (Get-SetupText 'profileLanguage')) {
        $prompt.Mode = 'choices'
        $choices['fr'] = 'Fran' + [char]231 + 'ais'
        $choices['en'] = 'English'
    } elseif ($Text -eq (Get-SetupText 'account')) {
        $choices['open'] = $Labels.open
    } elseif ($Text -eq (Get-SetupText 'stepAction')) {
        $prompt.Mode = 'choices'
        if ($script:GitHubLogin) {
            $prompt.Text = $Labels.githubPrompt
            $choices['done'] = $Labels.loginStart
        } else {
            $prompt.Text = $Labels.continuePrompt
            $choices['done'] = $Labels.done
            $choices['open'] = $Labels.open
        }
    } elseif ($Text -eq (Get-SetupText 'firstLoginAction')) {
        $prompt.Mode = 'choices'
        $choices['done'] = $Labels.login
        $choices['password'] = $Labels.password
        $choices['open'] = $Labels.open
    } elseif ($Text -eq (Get-SetupText 'recoveryChoice') -and $script:Menu.Count) {
        $prompt.Mode = 'choices'
        $prompt.Text = $Labels.menu
        foreach ($key in $script:Menu.Keys) { if ($key -ne '0') { $choices[$key] = $script:Menu[$key] } }
    } elseif ($Text -eq (Get-SetupText 'websiteAction') -or $Text -eq (Get-SetupText 'cloudRecoveryAction')) {
        $prompt.Mode = 'choices'
        $prompt.Text = $Labels.retryPrompt
        $choices['retry'] = $Labels.retry
        if ($Text -eq (Get-SetupText 'websiteAction')) { $choices['open'] = $Labels.open }
        else { $choices['token'] = $Labels.token }
    } elseif ($Text -eq (Get-SetupText 'githubRetry') -or $Text -eq (Get-SetupText 'dependenciesAction')) {
        $prompt.Mode = 'choices'
        $prompt.Text = $Labels.retryPrompt
        $choices['1'] = $Labels.retry
    }
    $Events.Add($prompt)
    $reply = $Answers.Take()
    if ($reply.Pause) { throw [OperationCanceledException]::new() }
    if ($AsSecureString) {
        if ($reply.Value -is [Security.SecureString]) { return $reply.Value }
        if ($reply.Value -ceq 'open' -and $choices.Contains('open')) {
            return ConvertTo-SecureString 'open' -AsPlainText -Force
        }
        throw [InvalidOperationException]::new()
    }
    $value = ([string]$reply.Value).Trim()
    if (-not $value -and $prompt.Mode -ne 'confirm') { return $Default }
    return $value
}
