$ErrorActionPreference = "Stop"

$node = Join-Path $env:ProgramFiles "nodejs\node.exe"
if (-not (Test-Path $node)) {
  throw "System Node not found at $node. Install Node.js 20 LTS from nodejs.org."
}

$npm = Join-Path $env:ProgramFiles "nodejs\npm.cmd"
if (-not (Test-Path $npm)) {
  throw "npm not found at $npm."
}

# Ensure native modules (better-sqlite3) match Node 20 ABI (115).
# Cursor's bundled Node can appear first in PATH; force using system Node 20 via cmd + PATH.
cmd /d /s /c "set PATH=$env:ProgramFiles\nodejs;%PATH%&& cd /d .. && cd /d web && npm rebuild better-sqlite3" | Out-Host
