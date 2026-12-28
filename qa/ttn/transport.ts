// Included only in the QA package. A renderer cannot choose a URL, method,
// credentials or headers other than the submit topic list.
const endpoints = new Map([
  ['/color-ttn/submit', 'http://127.0.0.1:33281/submit'],
  ['/color-ttn/lookup', 'http://127.0.0.1:33281/lookup'],
  ...['lookup', 'issue', 'settle', 'status'].map(
    name => ['/epic-color-ttn/' + name, 'http://127.0.0.1:33282/' + name] as const
  )
]);

export function bridgeRequest(route: string, body: unknown, topics?: string) {
  const url = endpoints.get(route);
  if (!url) throw Error('Unsupported TTN route.');
  const submit = route === '/color-ttn/submit';
  const headers: Record<string, string> = { 'Content-Type': submit ? 'application/octet-stream' : 'application/json' };
  if (submit) {
    if (!(body instanceof Uint8Array) || !body.length || body.length > 2097152 ||
        typeof topics !== 'string' || topics.length > 8192) throw Error('Invalid TTN submission.');
    const parsed = JSON.parse(topics);
    if (!Array.isArray(parsed) || !parsed.length || !parsed.every(
      item => typeof item === 'string' && /^tm_color(?:_[a-f0-9]{64}_0)?$/.test(item)
    )) throw Error('Unexpected TTN topic.');
    headers['X-Topics'] = JSON.stringify(parsed);
    return { url, headers, body };
  }
  if (typeof body !== 'string' || Buffer.byteLength(body) > 3145728 || topics !== undefined)
    throw Error('Invalid TTN request.');
  return { url, headers, body };
}
