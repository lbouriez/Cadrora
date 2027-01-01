#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('fr', 'en')][string]$Language = $(if ((Get-UICulture).TwoLetterISOLanguageName -eq 'fr') { 'fr' } else { 'en' }),
    [switch]$SmokeTest
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$desktopDir = Join-Path $PSScriptRoot 'scripts/setup/desktop'
function Get-DesktopLabels {
    param([string]$Code)
    Get-Content -LiteralPath (Join-Path $desktopDir "$Code.json") -Raw -Encoding UTF8 | ConvertFrom-Json
}
if ($env:OS -ne 'Windows_NT' -or [Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') {
    throw (Get-DesktopLabels $Language).windows
}
Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
$xaml = Get-Content -LiteralPath (Join-Path $desktopDir 'window.xaml') -Raw -Encoding UTF8
$window = [Windows.Markup.XamlReader]::Parse($xaml)
$area = [Windows.SystemParameters]::WorkArea
$window.MinHeight = [Math]::Min($window.MinHeight, $area.Height)
$window.MinWidth = [Math]::Min($window.MinWidth, $area.Width)
$window.Height = [Math]::Min($window.Height, $area.Height)
$window.Width = [Math]::Min($window.Width, $area.Width)
$ui = @{}
foreach ($node in ([xml]$xaml).SelectNodes('//*[@Name]')) {
    $name = $node.GetAttribute('Name')
    $ui[$name] = $window.FindName($name)
}
$logo = [Windows.Media.Imaging.BitmapImage]::new([uri](Join-Path $PSScriptRoot 'public/brand/cadrora-logo.png'))
$window.Icon = $logo
$ui.Mark.Source = $logo
$session = @{ Running = $false; Waiting = $false; Result = ''; Phase = -1; Clear = $true; Mode = '' }
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromMilliseconds(100)

function Set-DesktopPhase {
    param([int]$Phase)
    if ($session.Phase -eq $Phase) { return }
    $session.Phase = $Phase
    $ui.Rail.Children.Clear()
    $ui.Heading.Text = $labels.steps[$Phase]
    $ui.Kicker.Text = $labels.stage -f ($Phase + 1)
    for ($i = 0; $i -lt $labels.steps.Count; $i++) {
        $tile = [Windows.Controls.Border]::new()
        $tile.CornerRadius = [Windows.CornerRadius]::new(9)
        $tile.Padding = [Windows.Thickness]::new(10,13,7,13)
        $tile.Margin = [Windows.Thickness]::new(0,0,0,7)
        $caption = [Windows.Controls.TextBlock]::new()
        $caption.Text = ('{0:00}   {1}' -f ($i+1), $labels.steps[$i])
        $caption.FontSize = 14
        $caption.Foreground = $window.FindResource('Rule')
        if ($i -eq $Phase) {
            $tile.Background = $window.FindResource('Accent')
            $caption.FontWeight = 'SemiBold'
            $caption.Foreground = [Windows.Media.Brushes]::White
        }
        $tile.Child = $caption
        [void]$ui.Rail.Children.Add($tile)
    }
}

function Show-DesktopHome {
    $session.Phase = -1
    $session.Result = ''
    $session.Mode = ''
    Set-DesktopPhase 0
    $ui.Kicker.Text = $labels.eyebrow
    $ui.Heading.Text = $labels.intro
    foreach ($control in 'Welcome','Start','Diagnose') { $ui[$control].Visibility = 'Visible' }
    foreach ($control in 'Back','CloseWindow','History','Busy','Question','Submit','Pause') { $ui[$control].Visibility = 'Collapsed' }
    $ui.LanguagePicker.IsEnabled = $true
    $ui.Cards.Children.Clear()
    $ui.Log.Clear()
    $ui.Scroll.ScrollToTop()
}

function Set-DesktopLanguage {
    $script:Language = $ui.LanguagePicker.SelectedItem.Tag
    $script:labels = Get-DesktopLabels $Language
    $window.Title = $labels.title
    [Windows.Automation.AutomationProperties]::SetName($ui.LanguagePicker, $labels.language)
    foreach ($name in 'Description','Promise','Resume','PrivateHint','Status','FaceText','FaceHint','EditText','LocalText','ReplaceText') {
        $key = switch ($name) {
            'FaceText' { 'faces' }
            'FaceHint' { 'facesHelp' }
            'EditText' { 'edit' }
            'LocalText' { 'local' }
            'ReplaceText' { 'replace' }
            'PrivateHint' { 'private' }
            'Status' { 'busy' }
            default { $name }
        }
        $ui[$name].Text = $labels.$key
    }
    foreach ($name in 'Start','Diagnose','Back','Pause') { $ui[$name].Content = $labels.$name }
    $ui.CloseWindow.Content = $labels.close
    $ui.Options.Header = $labels.options
    $ui.History.Header = $labels.activity
    Show-DesktopHome
}

function Set-DesktopBusy {
    $session.Waiting = $false
    $session.Clear = $true
    if ($session.Mode -eq 'confirm') { $ui.Heading.Text = $labels.steps[$session.Phase] }
    $ui.Question.Visibility = 'Collapsed'
    $ui.Pause.Visibility = 'Collapsed'
    $ui.Submit.Visibility = 'Collapsed'
    $ui.Busy.Visibility = 'Visible'
    $ui.Status.Text = $labels.busy
    $ui.Progress.IsIndeterminate = $true
}

function Start-DesktopSetup {
    param([bool]$Diagnose)
    if ($session.Running) { return }
    $options = @{ Language = $Language; Diagnose = $Diagnose; EditAnswers = $ui.EditAnswers.IsChecked
        ReplaceToken = $ui.ReplaceToken.IsChecked; FaceSearch = $ui.Faces.IsChecked; PublishFromPC = $ui.Local.IsChecked }
    foreach ($name in 'Welcome','Start','Diagnose') { $ui[$name].Visibility = 'Collapsed' }
    $ui.LanguagePicker.IsEnabled = $false
    $ui.Heading.Text = if ($Diagnose) { $labels.diagnose } else { $labels.steps[0] }
    $ui.Kicker.Text = $labels.stage -f 1
    Set-DesktopBusy
    $session.Events = [Collections.Concurrent.BlockingCollection[object]]::new()
    $session.Answers = [Collections.Concurrent.BlockingCollection[object]]::new()
    $session.Engine = [PowerShell]::Create()
    [void]$session.Engine.AddCommand((Join-Path $desktopDir 'run.ps1')).AddParameter('Root',$PSScriptRoot).AddParameter('Options',$options).AddParameter('Events',$session.Events).AddParameter('Answers',$session.Answers)
    $session.Job = $session.Engine.BeginInvoke()
    $session.Running = $true
    $timer.Start()
}

function Send-DesktopAnswer {
    param([string]$Choice = '', [switch]$Pause)
    if (-not $session.Waiting) { return }
    $value = $Choice
    if (-not $Pause -and -not $Choice) {
        if ($session.Mode -eq 'secret') { $value = $ui.Secret.SecurePassword }
        elseif ($session.Mode -eq 'choices') { return }
        else { $value = $ui.Field.Text.Trim() }
    }
    if (-not $Pause -and $session.Mode -eq 'confirm' -and $value -cne $session.ConfirmHost) { return }
    $ui.Secret.Clear()
    $ui.Field.Clear()
    Set-DesktopBusy
    $session.Answers.Add(@{ Pause = $Pause.IsPresent; Value = $value })
}

function Add-DesktopCard {
    param($Message)
    if ($session.Clear) {
        $session.Clear = $false
        $ui.Cards.Children.Clear()
        $ui.Scroll.ScrollToTop()
    }
    if ($Message.Text -eq $session.LastCard) { return }
    $session.LastCard = $Message.Text
    $tone = switch ($Message.Tone) { 'Yellow' { 'Warning' } 'Green' { 'Success' } 'Cyan' { 'Ink' } default { 'Muted' } }
    $lines = $Message.Text -split '\r?\n', 2
    if ($Message.Heading) {
        $heading = [Windows.Controls.TextBlock]::new()
        $heading.FontWeight = 'SemiBold'
        $heading.FontSize = 16
        $heading.Foreground = $window.FindResource($tone)
        $heading.Text = $lines[0] -replace '^\S+ [1-5] \S+ 5 - ', ''
        $heading.Margin = [Windows.Thickness]::new(0,8,0,4)
        [void]$ui.Cards.Children.Add($heading)
    }
    if (-not $Message.Heading -or $lines.Count -gt 1) {
        $card = [Windows.Controls.TextBox]::new()
        $card.IsReadOnly = $true
        $card.IsTabStop = $false
        $card.Background = [Windows.Media.Brushes]::Transparent
        $card.Foreground = $window.FindResource($tone)
        $card.TextWrapping = 'Wrap'
        $card.BorderThickness = [Windows.Thickness]::new(0)
        $card.Margin = [Windows.Thickness]::new(0,4,0,4)
        $card.Text = if ($Message.Heading) { $lines[1].Trim() } else { $Message.Text }
        [void]$ui.Cards.Children.Add($card)
    }
    $ui.Log.AppendText($Message.Text + [Environment]::NewLine + [Environment]::NewLine)
    $ui.History.Visibility = 'Visible'
    $ui.Scroll.ScrollToBottom()
}

function Show-DesktopPrompt {
    param($Message)
    $session.Mode = $Message.Mode
    $session.ConfirmHost = $Message['ConfirmHost']
    $ui.Submit.IsEnabled = $session.Mode -ne 'confirm'
    $session.Waiting = $true
    $session.LastCard = ''
    $ui.Busy.Visibility = 'Collapsed'
    $ui.Progress.IsIndeterminate = $false
    $ui.Pause.Visibility = 'Visible'
    $ui.Question.Visibility = 'Visible'
    $ui.Prompt.Text = $Message.Text
    $ui.Submit.Content = $Message.Submit
    $ui.Choices.Children.Clear()
    $ui.History.IsExpanded = $false
    foreach ($name in 'Secret','Field','Submit','PrivateHint') { $ui[$name].Visibility = 'Collapsed' }
    if ($Message.Mode -ne 'choices') {
        $ui.Submit.Visibility = 'Visible'
        $field = $ui.Field
        if ($Message.Mode -eq 'secret') {
            $field = $ui.Secret
            $ui.PrivateHint.Visibility = 'Visible'
        } else {
            $field.Text = $Message.Default
            $field.SelectAll()
        }
        $field.Visibility = 'Visible'
        [Windows.Automation.AutomationProperties]::SetName($field, $Message.Text)
        [void]$field.Focus()
    }
    foreach ($action in $Message.Choices.GetEnumerator()) {
        $button = [Windows.Controls.Button]::new()
        $button.Tag = $action.Key
        $caption = [Windows.Controls.TextBlock]::new()
        $caption.Text = $action.Value
        $button.Content = $caption
        [Windows.Automation.AutomationProperties]::SetName($button, $caption.Text)
        # A private prompt can offer a secondary action without a default.
        if ($Message.Mode -eq 'choices' -and $action.Key -ceq $Message['Default']) {
            $button.Style = $window.FindResource('Primary')
        }
        $button.Add_Click({ param($sender,$e) Send-DesktopAnswer -Choice $sender.Tag })
        [void]$ui.Choices.Children.Add($button)
    }
    # Keep the review card visible even if a long publication plan precedes the field.
    if ($Message.Mode -eq 'confirm') { $ui.Heading.Text = $labels.review }
    $ui.Scroll.ScrollToTop()
}

function Update-DesktopSetup {
    if (-not $session.Running) { return }
    $complete = $session.Job.IsCompleted
    $message = $null
    while ($session.Events.TryTake([ref]$message)) {
        if ($message.Kind -ne 'Finish') { Set-DesktopPhase $message.Phase }
        switch ($message.Kind) {
            'Card' { Add-DesktopCard $message }
            'Prompt' { Show-DesktopPrompt $message }
            'Finish' { $session.Result = $message.Result }
        }
    }
    if (-not $complete) { return }
    $timer.Stop()
    try { [void]$session.Engine.EndInvoke($session.Job) } catch { $session.Result = 'error' }
    $session.Engine.Dispose()
    $session.Answers.Dispose()
    $session.Events.Dispose()
    $session.Running = $false
    $session.Waiting = $false
    $ui.Progress.IsIndeterminate = $false
    $ui.Busy.Visibility = 'Collapsed'
    if (-not $session.Result) { $session.Result = 'error' }
    $result = $session.Result
    $ui.Heading.Text = $labels.$result
    if ($result -eq 'stopped') { Add-DesktopCard @{ Text = $labels.resume; Tone = 'Gray'; Heading = $false } }
    if ($result -eq 'error' -and $ui.Cards.Children.Count -eq 0) {
        Add-DesktopCard @{ Text = $labels.fallback; Tone = 'Yellow'; Heading = $false }
    }
    $ui.Back.Visibility = 'Visible'
    $ui.CloseWindow.Visibility = 'Visible'
    $ui.Scroll.ScrollToTop()
}

$session.LastCard = ''
$ui.LanguagePicker.SelectedIndex = if ($Language -eq 'fr') { 0 } else { 1 }
Set-DesktopLanguage
$ui.LanguagePicker.Add_SelectionChanged({ Set-DesktopLanguage })
$ui.Start.Add_Click({ Start-DesktopSetup $false })
$ui.Diagnose.Add_Click({ Start-DesktopSetup $true })
$ui.Pause.Add_Click({ Send-DesktopAnswer -Pause })
$ui.Submit.Add_Click({ Send-DesktopAnswer })
$ui.Field.Add_TextChanged({
    if ($session.Mode -eq 'confirm') { $ui.Submit.IsEnabled = $ui.Field.Text.Trim() -ceq $session.ConfirmHost }
})
$ui.Field.Add_KeyDown({ param($sender,$e)
    if ($e.Key -eq 'Return' -and $session.Mode -eq 'text') { $e.Handled = $true; Send-DesktopAnswer }
})
$ui.Secret.Add_KeyDown({ param($sender,$e)
    if ($e.Key -eq 'Return') { $e.Handled = $true; Send-DesktopAnswer }
})
$ui.Back.Add_Click({
    foreach ($name in 'EditAnswers','ReplaceToken','Faces','Local') { $ui[$name].IsChecked = $false }
    $session.LastCard = ''
    Show-DesktopHome
})
$ui.CloseWindow.Add_Click({ $window.Close() })
$window.Add_Closing({ param($sender,$e)
    if ($session.Running) {
        $e.Cancel = $true
        if ($session.Waiting) { Send-DesktopAnswer -Pause }
        else { $ui.Status.Text = $labels.wait }
    }
})
$timer.Add_Tick({ Update-DesktopSetup })
if (-not $SmokeTest) { [void]$window.ShowDialog() }
