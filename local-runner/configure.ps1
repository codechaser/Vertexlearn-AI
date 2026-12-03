$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot
$rootEnvPath = Join-Path $repoRoot '.env'
$runnerEnvPath = Join-Path $PSScriptRoot '.env.runner'
if (-not (Test-Path -LiteralPath $rootEnvPath)) {
  throw 'Create the repository root .env from .env.example before configuring the local runner.'
}

$runnerValues = @{}
if (Test-Path -LiteralPath $runnerEnvPath) {
  Get-Content -LiteralPath $runnerEnvPath | ForEach-Object {
    if ($_ -match '^\s*(BRIDGE_AUTH_TOKEN|BRIDGE_AUTH_USER)=(.*)$') {
      $runnerValues[$matches[1]] = $matches[2].Trim().Trim('"').Trim("'")
    }
  }
}

function New-HexSecret([int]$length) {
  $bytes = [byte[]]::new($length)
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  return [Convert]::ToHexString($bytes).ToLowerInvariant()
}

if (-not $runnerValues['BRIDGE_AUTH_TOKEN'] -or $runnerValues['BRIDGE_AUTH_TOKEN'].Length -lt 32) { $runnerValues['BRIDGE_AUTH_TOKEN'] = New-HexSecret 32 }
if (-not $runnerValues['BRIDGE_AUTH_USER'] -or $runnerValues['BRIDGE_AUTH_USER'].Length -lt 16) { $runnerValues['BRIDGE_AUTH_USER'] = New-HexSecret 24 }
$encoding = [System.Text.UTF8Encoding]::new($false)
[IO.Directory]::CreateDirectory($PSScriptRoot) | Out-Null
[IO.File]::WriteAllLines($runnerEnvPath, @(
  "BRIDGE_AUTH_TOKEN=$($runnerValues['BRIDGE_AUTH_TOKEN'])",
  "BRIDGE_AUTH_USER=$($runnerValues['BRIDGE_AUTH_USER'])"
), $encoding)

$lines = [System.Collections.Generic.List[string]]::new()
foreach ($line in [IO.File]::ReadAllLines($rootEnvPath)) { $lines.Add($line) }
$settings = @{
  CODE_RUNNER_URL = 'http://127.0.0.1:2359'
  CODE_RUNNER_AUTH_TOKEN = $runnerValues['BRIDGE_AUTH_TOKEN']
  CODE_RUNNER_AUTH_USER = $runnerValues['BRIDGE_AUTH_USER']
  CODE_RUNNER_TIMEOUT_MS = '30000'
}
foreach ($key in $settings.Keys) {
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match ('^\s*' + [regex]::Escape($key) + '=')) {
      $lines[$i] = "$key=$($settings[$key])"
      $found = $true
      break
    }
  }
  if (-not $found) { $lines.Add("$key=$($settings[$key])") }
}
[IO.File]::WriteAllLines($rootEnvPath, $lines, $encoding)
Write-Host 'Local runner settings configured. Secret values were not printed.'
