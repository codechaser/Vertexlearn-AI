$ErrorActionPreference = 'Stop'
$uri = 'http://127.0.0.1:2000/api/v2/packages'
$packages = Invoke-RestMethod -Uri $uri -TimeoutSec 20
foreach ($runtime in @('python', 'node', 'gcc', 'java')) {
  if ($packages | Where-Object { $_.language -eq $runtime -and $_.installed }) {
    Write-Host "Piston runtime already installed: $runtime"
    continue
  }
  Write-Host "Installing Piston runtime: $runtime"
  $body = @{ language = $runtime; version = '*' } | ConvertTo-Json
  try {
    $result = Invoke-RestMethod -Method Post -Uri $uri -ContentType 'application/json' -Body $body -TimeoutSec 600
  } catch {
    throw "Could not install Piston runtime '$runtime': $($_.Exception.Message)"
  }
  if (-not $result.language) { throw "Piston did not confirm runtime installation: $runtime" }
  $packages = Invoke-RestMethod -Uri $uri -TimeoutSec 20
  if (-not ($packages | Where-Object { $_.language -eq $runtime -and $_.installed })) {
    throw "Piston did not report the runtime as installed: $runtime"
  }
}
