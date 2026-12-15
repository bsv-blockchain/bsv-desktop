/**
 * 2121 and 3321, except in a dev or test run (not packaged) started with
 * BSV_DESKTOP_BRIDGE_PORTS=<https>,<http> (e.g. 12121,13321), so it can run beside an
 * installed copy that holds the real ports. An installed app never reads it.
 */
export function bridgePorts (setting: string | undefined, packaged: boolean): [number, number] {
  const fallback: [number, number] = [2121, 3321];
  if (packaged || !setting) return fallback;
  const ports = setting.split(',').map(part => Number(part.trim()));
  const valid = ports.length === 2 && ports.every(port => Number.isInteger(port) && port >= 1024 && port <= 65535) && ports[0] !== ports[1];
  return valid ? [ports[0], ports[1]] : fallback;
}
