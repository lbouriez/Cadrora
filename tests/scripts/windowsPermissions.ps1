# Offline role split and one-use token verification. No Windows-only APIs.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$root = Split-Path (Split-Path $PSScriptRoot)
. (Join-Path $root 'scripts/setup/windows.ps1')
$script:SetupText = Get-Content (Join-Path $root 'scripts/setup/messages.en.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$script:reads = 0
$script:asked = 0
function Write-SetupBlock { param($Text) }
function Open-SetupPage { param($Url) if ($Url -ne 'https://dash.cloudflare.com/profile/api-tokens') { throw 'Wrong verification URL' } }
function Read-SetupPrompt {
    param($Text, [switch]$AsSecureString)
    if (-not $AsSecureString) { throw 'Plaintext input' }
    $script:asked++
    return ConvertTo-SecureString 'fixture-user' -AsPlainText -Force
}
function Save-SetupPrivateValue { throw 'Single-use token persisted' }
function Invoke-SetupCloudflareRead {
    param($Path, $Token)
    $script:reads++
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Token)
    try {
        if ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) -cne 'fixture-user') { throw 'Wrong Turnstile token' }
    } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
    if ($Path -notlike 'accounts/*/challenges/widgets/public-test') { throw 'Unexpected operation' }
    return @{ ok = $true; result = [pscustomobject]@{
        sitekey = 'public-test'; secret = 'fixture-widget'; mode = 'managed'
        domains = @('photos.example.com'); clearance_level = 'no_clearance'
    } }
}
$cloud = @{ Account = ('a' * 32); SiteKey = 'public-test'
    Turnstile = (ConvertTo-SecureString 'fixture-widget' -AsPlainText -Force) }
foreach ($value in @('cfat_fixture', 'fixture-user')) {
    $cloud.Token = ConvertTo-SecureString $value -AsPlainText -Force
    $result = Test-SetupCloudflareStep 'turnstile' $cloud 'photos.example.com'
    if (-not $result.ok) { throw 'Widget validation failed' }
    $cloud.Token.Dispose()
}
$cloud.Turnstile.Dispose()
if ($script:reads -ne 2 -or $script:asked -ne 1) { throw 'Expected one temporary user token' }
if ((Get-SetupTokenUrl $cloud.Account) -ne "https://dash.cloudflare.com/$($cloud.Account)/settings/api-tokens") { throw 'Unexpected token page' }
if ((Get-SetupText 'tokenStep') -notmatch 'Workers Admin' -or (Get-SetupText 'maintenanceTokenStep') -notmatch 'Editor') { throw 'Missing roles' }
Write-Output 'Windows permissions checks passed'
