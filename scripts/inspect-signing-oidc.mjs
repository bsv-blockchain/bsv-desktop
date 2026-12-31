import { pathToFileURL } from 'node:url'

// Decode only the response obtained directly from GitHub's runner OIDC API.
// This is an identity-discovery receipt, not a stand-alone JWT verifier.
export function signingClaims(token, env) {
  if (typeof token !== 'string' || token.length > 32768 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) {
    throw new Error('GitHub returned an invalid signing identity')
  }
  let claims
  try { claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) }
  catch { throw new Error('GitHub returned an invalid signing identity') }
  const workflow = 'bsv-blockchain/bsv-desktop/.github/workflows/azure-signing-check.yml@refs/heads/master'
  if (env.GITHUB_REPOSITORY !== 'bsv-blockchain/bsv-desktop' ||
      env.GITHUB_REPOSITORY_ID !== '1069524834' ||
      env.GITHUB_REF !== 'refs/heads/master' || env.GITHUB_WORKFLOW_REF !== workflow ||
      claims.iss !== 'https://token.actions.githubusercontent.com' ||
      claims.aud !== 'api://AzureADTokenExchange' ||
      claims.repository !== env.GITHUB_REPOSITORY || claims.repository_id !== env.GITHUB_REPOSITORY_ID ||
      claims.ref !== env.GITHUB_REF || claims.workflow_ref !== env.GITHUB_WORKFLOW_REF ||
      claims.actor_id !== env.GITHUB_ACTOR_ID || !/^[0-9]+$/.test(env.GITHUB_ACTOR_ID || '') ||
      claims.event_name !== 'workflow_dispatch' ||
      typeof claims.sub !== 'string' || !/^[a-zA-Z0-9_.:/@%\-]{1,600}$/.test(claims.sub)) {
    throw new Error('GitHub returned an unexpected signing workflow identity')
  }
  // Keep the allowlist explicit. Never return or print token, signature or any
  // additional claim, even when a newer GitHub token contains more fields.
  return { sub: claims.sub, aud: claims.aud, repository_id: claims.repository_id,
    ref: claims.ref, workflow_ref: claims.workflow_ref }
}

export async function inspectSigningIdentity(env, request = fetch) {
  let url
  try { url = new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL) }
  catch { throw new Error('GitHub runner OIDC request configuration is missing') }
  if (url.protocol !== 'https:' || !env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    throw new Error('GitHub runner OIDC request configuration is missing')
  }
  url.searchParams.set('audience', 'api://AzureADTokenExchange')
  const response = await request(url, {
    headers: { Authorization: 'Bearer ' + env.ACTIONS_ID_TOKEN_REQUEST_TOKEN }, redirect: 'error',
  })
  if (!response.ok) throw new Error('GitHub OIDC identity request failed')
  let result
  try { result = await response.json() }
  catch { throw new Error('GitHub returned an invalid signing identity') }
  return signingClaims(result?.value, env)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await inspectSigningIdentity(process.env))) }
  catch { console.error('GitHub signing identity discovery failed'); process.exitCode = 1 }
}
