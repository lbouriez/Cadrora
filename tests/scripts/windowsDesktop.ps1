# Load the real window on an STA thread without displaying it or performing any writes.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path (Split-Path $PSScriptRoot)
. (Join-Path $root 'setup-ui.ps1') -Language fr -SmokeTest

function Wait-DesktopTest([bool]$Prompt) {
    $limit = [DateTime]::UtcNow.AddSeconds(45)
    while ($session.Running -and -not ($Prompt -and $session.Waiting)) {
        Update-DesktopSetup
        if ([DateTime]::UtcNow -gt $limit) { throw 'The graphical installer did not respond.' }
        [void]$session.Job.AsyncWaitHandle.WaitOne(25)
    }
}
try {
    if ($ui.Rail.Children.Count -ne 5 -or $ui.Start.Content -ne $labels.start) { throw 'Incomplete start screen.' }
    $ui.LanguagePicker.SelectedIndex = 1
    if ($window.Title -ne 'Install Cadrora') { throw 'Language switch failed.' }
    Start-DesktopSetup $true
    Wait-DesktopTest $false
    if ($session.Result -ne 'checked' -or $ui.Cards.Children.Count -lt 4) { throw 'Diagnostics failed.' }
    Show-DesktopHome
    Start-DesktopSetup $false
    Wait-DesktopTest $true
    if (-not $session.Waiting -or $session.Mode -ne 'text') { throw 'Expected an installation name.' }
    Send-DesktopAnswer -Pause
    Wait-DesktopTest $false
    if ($session.Result -ne 'stopped') { throw 'Setup did not pause cleanly.' }
    Show-DesktopPrompt @{ Text = 'Token'; Mode = 'secret'; Submit = 'OK'; Choices = [ordered]@{ open = 'Open' } }
    if ($ui.Secret.Visibility -ne 'Visible' -or $ui.Field.Visibility -ne 'Collapsed') { throw 'Private field is not masked.' }
    Show-DesktopPrompt @{ Text = 'Review'; Mode = 'confirm'; Submit = 'Publish'; Choices = [ordered]@{}; Default = ''; ConfirmHost = 'photos.example.com' }
    foreach ($entry in '', 'https://photos.example.com', 'other.example.com', 'PHOTOS.example.com') {
        $ui.Field.Text = $entry
        if ($ui.Submit.IsEnabled) { throw 'Premature publication button.' }
        Send-DesktopAnswer
        if (-not $session.Waiting) { throw 'Invalid approval left the review screen.' }
    }
    $ui.Field.Text = 'photos.example.com'
    if (-not $ui.Submit.IsEnabled) { throw 'Exact hostname did not enable publication.' }
    'Windows desktop checks passed'
} finally {
    if ($session.Running) { $session.Engine.Stop(); $session.Engine.Dispose(); $session.Running = $false }
    $window.Close()
}
