[CmdletBinding()]
param([Parameter(Mandatory)][string]$File)
$ErrorActionPreference = 'Stop'
$signature = Get-AuthenticodeSignature -LiteralPath $File
if ($signature.Status -ne 'Valid' -or !$signature.SignerCertificate -or !$signature.TimeStamperCertificate) {
  throw 'Expected a trusted Authenticode signature and RFC3161 timestamp'
}
$sdk = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe' |
  Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1 -ExpandProperty FullName
if (!$sdk) { throw 'Windows SDK x64 SignTool is unavailable' }
& $sdk verify /pa /all /tw $File
if ($LASTEXITCODE -ne 0) { throw 'Independent Authenticode verification failed' }
$leaf = Join-Path $env:RUNNER_TEMP ([guid]::NewGuid().ToString() + '.signer.cer')
try {
  [IO.File]::WriteAllBytes($leaf, $signature.SignerCertificate.RawData)
  node "$PSScriptRoot/verify-azure-signing-profile.mjs" $leaf
  if ($LASTEXITCODE -ne 0) { throw 'Azure publisher or profile did not match' }
} finally {
  if (Test-Path -LiteralPath $leaf) { Remove-Item -LiteralPath $leaf }
}
