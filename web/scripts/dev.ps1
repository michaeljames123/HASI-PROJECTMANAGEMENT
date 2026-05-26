$ErrorActionPreference = "Stop"

if (-not $env:JWT_SECRET) {
  $env:JWT_SECRET = "dev_insecure_jwt_secret_change_me"
}

$port = if ($env:PORT) { [int]$env:PORT } else { 8080 }

function Stop-ProcessOnPort {
  param([int]$ListenPort)
  $lines = netstat -ano | Select-String ":$ListenPort\s"
  $pids = @()
  foreach ($line in $lines) {
    if ($line -match "LISTENING\s+(\d+)\s*$") {
      $pids += [int]$Matches[1]
    }
  }
  foreach ($processId in ($pids | Select-Object -Unique)) {
    if ($processId -le 0) { continue }
    $proc = Get-Process -Id $processId -ErrorAction SilentlyContinue
    if ($proc -and $proc.ProcessName -eq "node") {
      Write-Host "Stopping stale node process (PID $processId) on port $ListenPort..."
      Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
      Start-Sleep -Seconds 1
    }
  }
}

$node = Join-Path $env:ProgramFiles "nodejs\node.exe"
if (-not (Test-Path $node)) {
  throw "System Node not found at $node. Install Node.js 20 LTS from nodejs.org."
}

$nextCli = Join-Path $PSScriptRoot "..\node_modules\next\dist\bin\next"
if (-not (Test-Path $nextCli)) {
  throw "Next.js CLI not found. Run npm install in the web folder."
}

Stop-ProcessOnPort -ListenPort $port

$webRoot = Join-Path $PSScriptRoot ".."
Write-Host "Ensuring better-sqlite3 matches this Node version..."
Push-Location $webRoot
& npm rebuild better-sqlite3 2>$null
if ($LASTEXITCODE -ne 0) { Write-Warning "better-sqlite3 rebuild failed; login may return 500 until you run: npm rebuild better-sqlite3" }
Pop-Location

$syncScript = Join-Path $PSScriptRoot "..\..\scripts\sync-dev-api.mjs"
if (Test-Path $syncScript) {
  Write-Host "Syncing API URL for web + mobile..."
  & $node $syncScript
  if ($LASTEXITCODE -ne 0) { Write-Warning "API sync failed; mobile may use a stale IP." }
}

& $node $nextCli "dev" "-p" "$port" "-H" "0.0.0.0"
