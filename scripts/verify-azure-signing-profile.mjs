import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

// Exact CN and O on the active Azure Public Trust profile.
const publisher = 'Peer to Peer Privacy Systems Research LLC'
const publicTrust = '1.3.6.1.4.1.311.97.1.0'
const codeSigning = '1.3.6.1.5.5.7.3.3'
const lifetimeSigning = '1.3.6.1.4.1.311.10.3.13'

export function checkProfileOid(value) {
  if (!/^1\.3\.6\.1\.4\.1\.311\.97(?:\.(?:0|[1-9]\d*))+$/u.test(value) || value === publicTrust) {
    throw new Error('Configure the distinct EKU of the approved Azure certificate profile.')
  }
}

export function checkAzureSigningLeaf(certificate, profileOid) {
  checkProfileOid(profileOid)
  const { subject } = certificate.toLegacyObject()
  if (subject.CN !== publisher || subject.O !== publisher || certificate.ca) {
    throw new Error('Windows publisher differs from the verified Desktop legal identity.')
  }
  const usages = certificate.keyUsage ?? []
  if (![codeSigning, publicTrust, profileOid].every(oid => usages.includes(oid)) || usages.includes(lifetimeSigning)) {
    throw new Error('Expected a Public Trust code signing certificate from the approved Azure profile.')
  }
}

export function checkSigningConfig(env) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu
  for (const key of ['AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'AZURE_SUBSCRIPTION_ID']) {
    if (!uuid.test(env[key])) throw new Error('Missing or invalid ' + key)
  }
  for (const key of ['AZURE_ARTIFACT_SIGNING_ACCOUNT', 'AZURE_ARTIFACT_SIGNING_PROFILE']) {
    if (!env[key]?.trim() || env[key] !== env[key].trim() || /[\r\n/\\]/u.test(env[key])) {
      throw new Error('Missing or invalid ' + key)
    }
  }
  if (!/^https:\/\/[a-z][a-z0-9]*\.codesigning\.azure\.net\/?$/u.test(env.AZURE_ARTIFACT_SIGNING_ENDPOINT)) {
    throw new Error('Use the official Azure signing service endpoint for the account region.')
  }
  checkProfileOid(env.AZURE_ARTIFACT_SIGNING_PROFILE_EKU)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--check-config') {
    checkSigningConfig(process.env)
  } else {
    checkAzureSigningLeaf(new X509Certificate(readFileSync(process.argv[2])), process.env.AZURE_ARTIFACT_SIGNING_PROFILE_EKU)
  }
}
