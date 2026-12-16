import net from 'node:net';

const ALLOWED_PUSH_HOSTS = new Set([
  'web.push.apple.com',
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
]);

export function isAllowedWebPushEndpoint(raw: string): boolean {
  try {
    const endpoint = new URL(raw);
    if (
      endpoint.protocol !== 'https:' ||
      (endpoint.port !== '' && endpoint.port !== '443') ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash
    ) return false;

    const host = endpoint.hostname.toLowerCase();
    if (net.isIP(host)) return false;
    return ALLOWED_PUSH_HOSTS.has(host) || host.endsWith('.notify.windows.com');
  } catch {
    return false;
  }
}

export function isValidWebPushKey(value: unknown, expectedBytes: number): value is string {
  if (
    typeof value !== 'string' ||
    value.length < 16 ||
    value.length > 256 ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  ) return false;

  try {
    return Buffer.from(value, 'base64url').length === expectedBytes;
  } catch {
    return false;
  }
}


export function isValidVapidSubject(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 512) return false;
  if (/^mailto:[^\\s@]+@[^\\s@]+$/.test(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash;
  } catch {
    return false;
  }
}
