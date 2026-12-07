[CmdletBinding()]
param([switch]$OpenBrowser)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$privateDir = Join-Path $repo '.local-ai'
New-Item -ItemType Directory -Force -Path $privateDir | Out-Null
if (-not (Test-Path -LiteralPath (Join-Path $privateDir 'shop-preview\snapshot.json'))) {
  throw 'Create a preview copy first: npx ts-node scripts/start-local-ai.ts --source-db PATH. This launcher will never use the original database directly.'
}
try { $null = Invoke-RestMethod 'http://127.0.0.1:11434/api/version' -TimeoutSec 2 }
catch {
  $ollama = (Get-Command ollama -ErrorAction Stop).Source
  $env:OLLAMA_HOST = '127.0.0.1:11434'
  $env:OLLAMA_NO_CLOUD = '1'
  $env:OLLAMA_NUM_PARALLEL = '1'
  $env:OLLAMA_MAX_LOADED_MODELS = '1'
  $env:OLLAMA_KEEP_ALIVE = '5m'
  Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden -WorkingDirectory $repo `
    -RedirectStandardOutput (Join-Path $privateDir 'ollama.stdout.log') `
    -RedirectStandardError (Join-Path $privateDir 'ollama.stderr.log') | Out-Null
  $ready = $false
  for ($i = 0; $i -lt 15; $i++) {
    try { $null = Invoke-RestMethod 'http://127.0.0.1:11434/api/version' -TimeoutSec 2; $ready = $true; break }
    catch { Start-Sleep -Seconds 1 }
  }
  if (-not $ready) { throw 'Local Ollama did not start. Inspect .local-ai/ollama.stderr.log.' }
}
$model = Invoke-RestMethod 'http://127.0.0.1:11434/api/show' -Method Post -ContentType 'application/json' -Body '{"model":"bmf-owner:v1"}' -TimeoutSec 5
if ($model.details.format -ne 'gguf' -or $model.remote_model -or $model.remote_host) { throw 'The expected installed local model is unavailable. Run ollama create bmf-owner:v1 -f config/local-ai.Modelfile.' }
$health = $null
try { $health = Invoke-RestMethod 'http://127.0.0.1:8789/api/health' -TimeoutSec 2 } catch {}
if (-not $health) {
  $node = (Get-Command node -ErrorAction Stop).Source
  $register = Join-Path $repo 'node_modules\ts-node\register'
  if (-not (Test-Path -LiteralPath $register)) { throw 'Install the project dependencies with npm ci first.' }
  $entry = Join-Path $PSScriptRoot 'start-local-ai.ts'
  Start-Process -FilePath $node -ArgumentList @('-r', ('"' + $register + '"'), ('"' + $entry + '"'), '--resume') `
    -WorkingDirectory $repo -WindowStyle Hidden -RedirectStandardOutput (Join-Path $privateDir 'preview.stdout.log') `
    -RedirectStandardError (Join-Path $privateDir 'preview.stderr.log') | Out-Null
  for ($i = 0; $i -lt 45; $i++) {
    try { $health = Invoke-RestMethod 'http://127.0.0.1:8789/api/health' -TimeoutSec 2; break }
    catch { Start-Sleep -Seconds 1 }
  }
}
if (-not $health -or $health.inputMode -ne 'dashboard' -or $health.qaMode -notlike '*bmf-owner:v1*preview copy*' `
  -or $health.groupSheetSend -or $health.ownerSheetDm -or $health.groupNightlySummary) {
  throw 'The expected isolated local preview could not be verified. Inspect .local-ai/preview.stderr.log.'
}
Write-Output 'Local AI preview ready at http://127.0.0.1:8789 (this PC only).'
if ($OpenBrowser) { Start-Process 'http://127.0.0.1:8789' }
