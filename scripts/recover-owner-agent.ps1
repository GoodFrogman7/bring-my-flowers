[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Archive)
$ErrorActionPreference = 'Stop'
$expectedCommit = '2fb1b9805757d160d37913b3bfb6af107c917d7d'
$expectedHash = 'c161fa731ed8d257dced123c6fdb60ce1598b1d7f82eb65574efd09e7ea7ea67'
$repo = Split-Path -Parent $PSScriptRoot
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
if ((Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedHash) {
  throw 'Archive checksum differs from the tested browser workspace download. No Git changes made.'
}
$ref = 'refs/heads/codex/local-owner-agent'
$existing = & git -C $repo rev-parse --verify --quiet $ref
if ($LASTEXITCODE -eq 0) {
  if ($existing -ne $expectedCommit) { throw 'The owner-agent branch already exists at another commit. It will not be overwritten.' }
  Write-Output "Already recovered $expectedCommit"
  exit 0
}
# Read only the known bundle entry; never extract arbitrary archive paths.
Add-Type -AssemblyName System.IO.Compression.FileSystem
$directory = Join-Path $repo '.local-ai\recovery'
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$bundlePath = Join-Path $directory 'bring-my-flowers-local.bundle'
$zip = [System.IO.Compression.ZipFile]::OpenRead($archivePath)
try {
  $entry = $zip.GetEntry('bring-my-flowers-local.bundle')
  if ($null -eq $entry -or $entry.Length -gt 10000000) { throw 'Expected bounded Git bundle not found.' }
  [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $bundlePath, $true)
} finally { $zip.Dispose() }
& git -C $repo bundle verify $bundlePath
if ($LASTEXITCODE -ne 0) { throw 'Bundle verification failed. Fetch origin claude/brave-fermi-2lvlfq if the prerequisite is missing.' }
$heads = & git -C $repo bundle list-heads $bundlePath $ref
if ($LASTEXITCODE -ne 0 -or $heads -ne "$expectedCommit $ref") { throw 'The bundle does not contain the expected branch head.' }
& git -C $repo fetch $bundlePath "${ref}:${ref}"
if ($LASTEXITCODE -ne 0) { throw 'Git bundle import failed.' }
$actual = & git -C $repo rev-parse $ref
if ($actual -ne $expectedCommit) { throw 'Imported branch verification failed.' }
Write-Output "Recovered $actual. Your current branch and working files have not been switched or overwritten."
