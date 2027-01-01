import type { EngineInterface } from 'claude-code'

const PORT = 43879
/** What the person registers with their Spotify app, to the letter. */
export const REDIRECT = `http://127.0.0.1:${PORT}/callback`
const TOKEN_URL = 'https://accounts.spotify.com/api/token'
const SCOPES =
  'playlist-read-private playlist-read-collaborative user-read-playback-state user-modify-playback-state user-library-read user-library-modify'
const WAIT_S = 300
const KEYCHAIN = ['-a', 'sidetrack', '-s', 'sidetrack']
// Where the mod kept its sign-in under its former name.
const OLD_KEYCHAIN = ['-a', 'spotify-player', '-s', 'claude-spotify-player']
/** The date on TERMS.md: a new one asks everyone to agree again. */
const AGREEMENT = '2026-12-31'

type Tokens = { access: string; refresh: string; expiresAt: number }

// Listens before it opens the browser, on this machine only, and prints the
// query Spotify redirects back with.
const LISTEN = `
use strict; use IO::Socket::INET;
my ($port, $url, $wait) = @ARGV;
$SIG{ALRM} = sub { exit 3 }; alarm $wait;
my $server = IO::Socket::INET->new(LocalAddr => '127.0.0.1', LocalPort => $port, Listen => 5, ReuseAddr => 1) or exit 2;
system('/usr/bin/open', $url) == 0 or exit 4;
while (my $client = $server->accept) {
  my $line = <$client>;
  if (defined $line && $line =~ m{^GET /callback\\?(\\S+) HTTP}) {
    my $query = $1;
    print $client "HTTP/1.1 200 OK\\r\\nContent-Type: text/html; charset=utf-8\\r\\nConnection: close\\r\\n\\r\\n<meta charset=utf-8><title>Sidetrack</title><p style='font:18px sans-serif;margin:3em'>\\xe5\\xae\\x8c\\xe6\\x88\\x90\\xef\\xbc\\x8c\\xe5\\x8f\\xaf\\xe4\\xbb\\xa5\\xe9\\x97\\x9c\\xe6\\x8e\\x89\\xe9\\x80\\x99\\xe5\\x80\\x8b\\xe5\\x88\\x86\\xe9\\xa0\\x81\\xe4\\xba\\x86\\xe3\\x80\\x82</p>";
    close $client; print $query; exit 0;
  }
  print $client "HTTP/1.1 404 Not Found\\r\\nConnection: close\\r\\n\\r\\n" if defined $line;
  close $client;
}`

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

const random = () => base64url(crypto.getRandomValues(new Uint8Array(48)))

const form = (fields: Record<string, string>) =>
  Object.entries(fields)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')

// Each person registers a Spotify app of their own. Its Client ID is public by
// design: the PKCE sign-in uses no client secret.
async function readClientId($: EngineInterface) {
  const id = await $.store.get('clientId')

  return typeof id === 'string' ? id : ''
}

export async function isSetUp($: EngineInterface) {
  return (await readClientId($)) !== ''
}

/** Keeps a pasted Client ID; false when it is not one. */
export async function setUp($: EngineInterface, text: string) {
  const id = text.trim()
  if (!/^[0-9a-f]{32}$/i.test(id)) return false
  await $.store.set('clientId', id)

  return true
}

async function readAgreement($: EngineInterface) {
  const held = await $.store.get('agreedTo')

  return typeof held === 'string' && held.startsWith(AGREEMENT) ? held : ''
}

export async function hasAgreed($: EngineInterface) {
  return (await readAgreement($)) !== ''
}

// Each agreement is told from the last, so that a sign-in from before an erasure
// does not pass for one the person agreed to afterwards.
export async function agree($: EngineInterface) {
  await $.store.set('agreedTo', `${AGREEMENT} ${random()}`)
}

async function readTokens($: EngineInterface): Promise<Tokens | null> {
  try {
    const { exitCode, stdout } = await $.process.run([
      '/usr/bin/security', 'find-generic-password', ...KEYCHAIN, '-w',
    ])
    if (exitCode !== 0) return null
    const held = JSON.parse(atob(stdout.trim())) as Partial<Tokens>

    return typeof held.access === 'string' && typeof held.refresh === 'string' && typeof held.expiresAt === 'number'
      ? { access: held.access, refresh: held.refresh, expiresAt: held.expiresAt }
      : null
  } catch {
    return null
  }
}

/**
 * Keeps the tokens got under `agreement`; false when the person erased their
 * data since. Erasing
 * withdraws the agreement before it empties the keychain, so whichever comes
 * last, this check or that deletion, leaves no tokens behind.
 */
async function writeTokens($: EngineInterface, tokens: Tokens, agreement: string): Promise<boolean> {
  // Through stdin: an argument would show the tokens in the process list.
  await $.process.run(['/usr/bin/security', '-i'], {
    stdin: `add-generic-password -U ${KEYCHAIN.join(' ')} -w ${btoa(JSON.stringify(tokens))}\n`,
  })
  if ((await readTokens($))?.refresh !== tokens.refresh) throw new Error('無法把登入資料存進鑰匙圈')
  if (agreement !== '' && (await readAgreement($)) === agreement) return true
  await signOut($)

  return false
}

async function askForTokens(
  $: EngineInterface,
  fields: Record<string, string>,
  oldRefresh: string,
): Promise<Tokens | null> {
  const { ok, status, text } = await $.http.fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ ...fields, client_id: await readClientId($) }),
  })
  if (status === 400) return null
  if (!ok) throw new Error(`Spotify 登入服務回應 ${status}`)
  const answer = JSON.parse(text) as { access_token: string; refresh_token?: string; expires_in: number }

  return {
    access: answer.access_token,
    refresh: answer.refresh_token ?? oldRefresh,
    expiresAt: (await $.clock.now()) + answer.expires_in * 1000,
  }
}

export async function isSignedIn($: EngineInterface) {
  return (await isSetUp($)) && (await hasAgreed($)) && (await readTokens($)) !== null
}

/** Signs in through the browser; throws with words for the person. */
export async function signIn($: EngineInterface) {
  const agreement = await readAgreement($)
  const verifier = random()
  const state = random()
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  const url = `https://accounts.spotify.com/authorize?${form({
    client_id: await readClientId($),
    response_type: 'code',
    redirect_uri: REDIRECT,
    scope: SCOPES,
    state,
    code_challenge_method: 'S256',
    code_challenge: base64url(new Uint8Array(hash)),
  })}`

  const { exitCode, stdout } = await $.process.run(
    ['/usr/bin/perl', '-e', LISTEN, String(PORT), url, String(WAIT_S)],
    { timeoutMs: (WAIT_S + 10) * 1000 },
  )
  if (exitCode === 2) throw new Error('另一個 session 正在登入，請先完成那一個')
  if (exitCode !== 0) throw new Error('沒有等到登入完成，請再試一次')

  const answer = new Map(stdout.split('&').map(pair => pair.split('=') as [string, string]))
  if (answer.get('state') !== state) throw new Error('登入回應不符，請再試一次')
  const code = answer.get('code')
  if (code === undefined) throw new Error('你沒有同意授權')

  const tokens = await askForTokens(
    $,
    { grant_type: 'authorization_code', code: decodeURIComponent(code), redirect_uri: REDIRECT, code_verifier: verifier },
    '',
  )
  if (tokens === null) throw new Error('Spotify 拒絕了這次登入，請再試一次')
  if (!(await writeTokens($, tokens, agreement))) throw new Error('登入已取消')
  await $.process.run(['/usr/bin/security', 'delete-generic-password', ...OLD_KEYCHAIN])
}

/** Empties the keychain; throws when anything may be left in it. */
export async function signOut($: EngineInterface) {
  let isEmpty = true
  for (const item of [KEYCHAIN, OLD_KEYCHAIN]) {
    const { exitCode } = await $.process.run(['/usr/bin/security', 'delete-generic-password', ...item])
    // 44: there was no such item.
    if (exitCode !== 0 && exitCode !== 44) isEmpty = false
  }
  if (!isEmpty) throw new Error('無法從鑰匙圈刪除登入資料')
}

// Sessions share one keychain entry, and a refresh may retire the old refresh
// token: when another session got there first, use what it stored.
async function freshTokens($: EngineInterface, stale: string | null): Promise<Tokens | null> {
  const agreement = await readAgreement($)
  const held = agreement === '' ? null : await readTokens($)
  if (held === null) return null
  if (held.access !== stale && held.expiresAt - 60_000 > (await $.clock.now())) return held

  const renewed = await askForTokens($, { grant_type: 'refresh_token', refresh_token: held.refresh }, held.refresh)
  if (renewed !== null) {
    return (await writeTokens($, renewed, agreement)) ? renewed : null
  }
  const later = await readTokens($)

  return later !== null && later.refresh !== held.refresh ? later : null
}

/** Calls the Web API; `null` when the person has to sign in again. */
export async function callApi($: EngineInterface, method: 'GET' | 'PUT' | 'DELETE', path: string) {
  let stale: string | null = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const tokens = await freshTokens($, stale)
    if (tokens === null) return null
    const answer = await $.http.fetch(`https://api.spotify.com/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${tokens.access}` },
    })
    if (answer.status !== 401) return answer
    stale = tokens.access
  }

  return null
}
