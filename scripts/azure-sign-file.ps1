[CmdletBinding()]
param([Parameter(Mandatory)][string]$File)
$ErrorActionPreference = 'Stop'
if ($env:WIN_SIGNING_MODE -ne 'azure') { throw 'Azure signing mode is required' }
if (!(Test-Path -LiteralPath $File -PathType Leaf)) { throw 'Signing input is missing' }
Import-Module ArtifactSigning -RequiredVersion 0.1.8 -ErrorAction Stop
# Azure/login's federated Azure CLI token is the sole credential path. Never
# accept a developer credential, a client secret or an interactive fallback.
$params = @{
  Endpoint = $env:AZURE_ARTIFACT_SIGNING_ENDPOINT
  CodeSigningAccountName = $env:AZURE_ARTIFACT_SIGNING_ACCOUNT
  CertificateProfileName = $env:AZURE_ARTIFACT_SIGNING_PROFILE
  Files = $File
  FileDigest = 'SHA256'
  TimestampRfc3161 = 'http://timestamp.acs.microsoft.com'
  TimestampDigest = 'SHA256'
  ExcludeEnvironmentCredential = $true
  ExcludeWorkloadIdentityCredential = $true
  ExcludeManagedIdentityCredential = $true
  ExcludeSharedTokenCacheCredential = $true
  ExcludeVisualStudioCredential = $true
  ExcludeVisualStudioCodeCredential = $true
  ExcludeAzureCliCredential = $false
  ExcludeAzurePowerShellCredential = $true
  ExcludeAzureDeveloperCliCredential = $true
  ExcludeInteractiveBrowserCredential = $true
}
Invoke-ArtifactSigning @params
& "$PSScriptRoot/verify-azure-windows.ps1" -File $File
