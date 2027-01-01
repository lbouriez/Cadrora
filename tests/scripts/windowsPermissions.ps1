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
$script:receiptMessage = "studio $('a' * 40) 41.1"
$script:liveTag = 'c' * 32
$cloud.ZoneId = 'zone'
$script:summary = @{ id = 'domain'; hostname = 'photos.example.com'; service = 'cadrora-studio'; zone_id = 'zone'; environment = 'production' }
$script:record = $script:summary.Clone()
$script:record.enabled = $true
$script:info = @{ page = 1; total_count = 1; total_pages = 1; count = 1 }
$empty = @{ ok = $true; result = @(); info = @{ page = 1; total_count = 0; total_pages = 0; count = 0; cursor = $null } }
if (-not (Test-SetupProofPage $empty $empty.result -AllowEmpty)) { throw 'Rejected a valid empty account zone search' }
$empty.info.cursors = @{ after = 'more' }
if (Test-SetupProofPage $empty $empty.result -AllowEmpty) { throw 'Accepted an incomplete account zone search' }
function Invoke-WebRequest {
    param([string]$Uri, [switch]$UseBasicParsing, $TimeoutSec, $MaximumRedirection, $Headers, $ErrorAction)
    if ($Uri -cne "https://photos.example.com/cadrora-release.json?release=$('c' * 32)" -or
        $MaximumRedirection -ne 0 -or $Headers.ContainsKey('Authorization')) { throw 'Unexpected marker request' }
    return @{ StatusCode = 200; Headers = @{ 'Content-Type' = 'application/json; charset=utf-8' }
        Content = [Text.Encoding]::UTF8.GetBytes((@{ release = $script:liveTag } | ConvertTo-Json)) }
}
function Invoke-SetupCloudflareRead {
    param($Path, $Token)
    $version = '11111111-1111-1111-1111-111111111111'
    if ($Path -like '*/deployments') {
        return @{ ok = $true; result = @{ deployments = @(@{ id = '22222222-2222-2222-2222-222222222222'
            versions = @(@{ version_id = $version; percentage = 100 }) }) } }
    }
    if ($Path -like '*/versions/*') {
        return @{ ok = $true; result = @{ id = $version; annotations = @{
            'workers/tag' = 'c' * 32; 'workers/message' = $script:receiptMessage
        } } }
    }
    if ($Path -ceq "accounts/$($cloud.Account)/workers/domains?hostname=photos.example.com") {
        return @{ ok = $true; result = @([pscustomobject]$script:summary); info = $script:info }
    }
    if ($Path -ceq "accounts/$($cloud.Account)/workers/domains/records/domain") {
        return @{ ok = $true; result = [pscustomobject]$script:record }
    }
    throw 'Unexpected operation'
}
$expected = @{ verifiedArtifact = $true; commit = 'a' * 40; runId = 41; runAttempt = 1 }
if (-not (Get-SetupDeploymentProof $cloud 'photos.example.com' 'studio' $expected)) { throw 'Expected a matching version' }
foreach ($field in @('id', 'zone_id', 'service', 'environment', 'hostname', 'enabled')) {
    $old = $script:record[$field]
    $script:record[$field] = 'unexpected'
    if (Get-SetupDeploymentProof $cloud 'photos.example.com' 'studio' $expected) { throw "Accepted a changed domain $field" }
    $script:record[$field] = $old
}
$script:info.total_pages = 2
if (Get-SetupDeploymentProof $cloud 'photos.example.com' 'studio' $expected) { throw 'Accepted a partial domain list' }
$script:info.total_pages = 1
$cloud.ZoneId = 'different-zone'
if (Get-SetupDeploymentProof $cloud 'photos.example.com' 'studio' $expected) { throw 'Accepted a domain from a different zone' }
$cloud.ZoneId = 'zone'
$script:summary.enabled = $false
if (Get-SetupDeploymentProof $cloud 'photos.example.com' 'studio' $expected) { throw 'Replaced explicit disabled state' }
$script:summary.Remove('enabled')
if (-not (Get-SetupDeploymentProof $cloud 'photos.example.com' 'studio' $expected)) { throw 'Recovery did not recheck the domain record' }
$script:liveTag = 'd' * 32
if (Get-SetupDeploymentProof $cloud 'photos.example.com' 'studio' $expected) { throw 'Accepted a different HTTPS release' }
$script:liveTag = 'c' * 32
$expected.runAttempt = 2
if (Get-SetupDeploymentProof $cloud 'photos.example.com' 'studio' $expected) { throw 'Accepted a version from a previous attempt' }
# Job links may only point to the reviewed repository, even for a matrix.
$script:opened = ''
function Get-SetupAnswer { param($Name) if ($Name -eq 'githubRepository') { return 'owner/Cadrora' } }
function Start-Process {
    param($Url, $WindowStyle)
    if ($env:CLOUDFLARE_API_TOKEN -or $env:TURNSTILE_SECRET_KEY) { throw 'Browser received publication secrets' }
    $script:opened = $Url
}
function Write-SetupText { param($Text, $Color) }
$expectedUrl = 'https://github.com/owner/Cadrora/actions/runs/42/job/182'
$savedToken = $env:CLOUDFLARE_API_TOKEN
$savedWidget = $env:TURNSTILE_SECRET_KEY
try {
    $env:CLOUDFLARE_API_TOKEN = 'fixture-token'
    $env:TURNSTILE_SECRET_KEY = 'fixture-widget'
    Open-SetupGitHubRun $expectedUrl
    if ($script:opened -cne $expectedUrl) { throw 'Missing matrix job link or secret inherited by browser' }
    if ($env:CLOUDFLARE_API_TOKEN -cne 'fixture-token' -or $env:TURNSTILE_SECRET_KEY -cne 'fixture-widget') {
        throw 'Publication environment lost after browser launch'
    }
} finally {
    $env:CLOUDFLARE_API_TOKEN = $savedToken
    $env:TURNSTILE_SECRET_KEY = $savedWidget
}
foreach ($url in @($expectedUrl.Replace('owner', 'other'), ($expectedUrl + '/extra'), ($expectedUrl + "`n"))) {
    $script:opened = ''
    $rejected = $false
    try { Open-SetupGitHubRun $url } catch { $rejected = $true }
    if (-not $rejected -or $script:opened) { throw 'Opened an unexpected GitHub job link' }
}
# A refused R2 read should still explain the minimum grant before offering a replacement.
function Invoke-SetupCloudflareRead { return @{ ok = $false; message = 'tokenRejected' } }
function Write-SetupText { param($Text) if ($Text -eq (Get-SetupText 'r2Help')) { $script:r2HelpShown = $true } }
function Read-SetupPrompt {
    if (-not $script:r2HelpShown) { throw 'Missing R2 help on token refusal' }
    return '0'
}
foreach ($language in @('fr', 'en')) {
    $script:SetupText = Get-Content (Join-Path $root "scripts/setup/messages.$language.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    $script:r2HelpShown = $false
    if (Confirm-SetupCloudflareStep 'r2' $cloud 'photos.example.com' 'https://dash.cloudflare.com/') { throw 'Accepted a refused R2 read' }
}
Write-Output 'Windows permissions checks passed'
