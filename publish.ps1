<#
.SYNOPSIS
  Publish dsh-superagent: git repo + npm package + market checklist.

.DESCRIPTION
  Run from the package root (publish/dsh-superagent). Steps:

    1. smoke test (node test/smoke.mjs)  -- aborts on failure
    2. git init / commit (skipped when -SkipGit or already committed)
    3. gh repo create <Owner>/<Repo> --public --source . --push
    4. npm pkg set repository... + npm publish --access public
    5. print the market registration steps

  Credentials: `gh auth login` and `npm login` must already be done.
  Network: pass -Proxy http://<proxy>:<port> when direct HTTPS is blocked;
  the proxy is probed first and dropped when it does not answer.

.EXAMPLE
  .\publish.ps1 -Owner yourname -Proxy http://127.0.0.1:8080
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Owner,
  [string]$Repo = 'dsh-superagent',
  [string]$Proxy = '',
  [switch]$SkipGit,
  [switch]$SkipNpm,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

function Step($text) { Write-Host "`n== $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "FAILED: $text" -ForegroundColor Red; exit 1 }

# ---- 1. smoke -------------------------------------------------------------
Step 'smoke test'
node test/smoke.mjs
if ($LASTEXITCODE -ne 0) { Fail 'node test/smoke.mjs did not pass' }

# ---- network --------------------------------------------------------------
if ($Proxy) {
  $probe = Test-NetConnection -ComputerName ([uri]$Proxy).Host -Port ([uri]$Proxy).Port -InformationLevel Quiet -WarningAction SilentlyContinue
  if ($probe) {
    $env:HTTPS_PROXY = $Proxy
    $env:HTTP_PROXY = $Proxy
    Remove-Item Env:NO_PROXY -ErrorAction SilentlyContinue
    Write-Host "using proxy $Proxy"
  } else {
    $env:NO_PROXY = '*'
    Remove-Item Env:HTTPS_PROXY -ErrorAction SilentlyContinue
    Remove-Item Env:HTTP_PROXY -ErrorAction SilentlyContinue
    Write-Host "proxy $Proxy unreachable, using direct connection"
  }
}

# ---- 2. git ---------------------------------------------------------------
if (-not $SkipGit) {
  Step 'git'
  if (-not (Test-Path .git)) {
    git init -b main
    if ($LASTEXITCODE -ne 0) { Fail 'git init' }
  }
  git add -A
  if ($LASTEXITCODE -ne 0) { Fail 'git add' }
  $staged = git diff --cached --name-only
  if ($staged) {
    git commit -m "feat: dsh-superagent 0.1.0" | Out-Host
    if ($LASTEXITCODE -ne 0) { Fail 'git commit' }
  } else {
    Write-Host 'nothing to commit'
  }
  if ($DryRun) {
    Write-Host "[dry-run] gh repo create $Owner/$Repo --public --source . --push"
  } else {
    $existing = git remote
    if (-not $existing) {
      gh repo create "$Owner/$Repo" --public --source . --push
      if ($LASTEXITCODE -ne 0) { Fail 'gh repo create / push' }
    } else {
      git push -u origin HEAD
      if ($LASTEXITCODE -ne 0) { Fail 'git push' }
    }
  }
}

# ---- 3. npm ---------------------------------------------------------------
if (-not $SkipNpm) {
  Step 'npm'
  $repoUrl = "git+https://github.com/$Owner/$Repo.git"
  npm pkg set "repository.type=git" "repository.url=$repoUrl" | Out-Host
  if ($DryRun) {
    Write-Host "[dry-run] npm publish --access public"
  } else {
    npm publish --access public
    if ($LASTEXITCODE -ne 0) { Fail 'npm publish' }
    npm view @omegalab/dsh-superagent version
  }
}

# ---- 4. market ------------------------------------------------------------
Step 'market'
Write-Host @"
Repository: https://github.com/$Owner/$Repo
Package:    https://www.npmjs.com/package/@omegalab/dsh-superagent
Install:    dsh plugin --profile desktop add @omegalab/dsh-superagent

The DSH market discovers plugins through catalog sources and then verifies the
npm package, so npm publish above is what makes it installable. To get listed:

  DSH 1024Store  PR to https://github.com/imsai-sh/awesome-deepseek-harness-plugins
  dshfind        https://dshfind.com   (submit per site instructions)
  dshmarket      https://dshmarket.com (submit per site instructions)
"@