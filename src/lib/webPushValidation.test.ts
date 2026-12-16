import { describe, expect, it } from 'vitest';
import { isAllowedWebPushEndpoint, isValidWebPushKey, isValidVapidSubject } from './webPushValidation';

describe('standard Web Push validation', () => {
  it('accepts known Apple, Google, Mozilla and Microsoft push endpoints', () => {
    expect(isAllowedWebPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    expect(isAllowedWebPushEndpoint('https://wns2-example.notify.windows.com/?token=abc')).toBe(true);
  });

  it('rejects non-HTTPS, non-provider, IP, credential and nonstandard-port endpoints', () => {
    expect(isAllowedWebPushEndpoint('http://web.push.apple.com/abc')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://attacker.example/push')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://user:pass@web.push.apple.com/push')).toBe(false);
    expect(isAllowedWebPushEndpoint('https://web.push.apple.com:8443/push')).toBe(false);
    expect(isAllowedWebPushEndpoint('not-a-url')).toBe(false);
  });

  it('validates base64url Web Push public and auth key lengths', () => {
    const p256dh = Buffer.alloc(65, 7).toString('base64url');
    const auth = Buffer.alloc(16, 9).toString('base64url');
    expect(isValidWebPushKey(p256dh, 65)).toBe(true);
    expect(isValidWebPushKey(auth, 16)).toBe(true);
    expect(isValidWebPushKey(Buffer.alloc(32).toString('base64url'), 65)).toBe(false);
    expect(isValidWebPushKey('bad key', 16)).toBe(false);
    expect(isValidWebPushKey('', 16)).toBe(false);
  });
});


describe('VAPID subject validation', () => {
  it('accepts mailto and HTTPS contact URIs', () => {
    expect(isValidVapidSubject('mailto:notifications@example.com')).toBe(true);
    expect(isValidVapidSubject('https://forsati-dz.onrender.com')).toBe(true);
  });

  it('rejects insecure or malformed contact URIs', () => {
    expect(isValidVapidSubject('http://forsati-dz.onrender.com')).toBe(false);
    expect(isValidVapidSubject('not-a-contact-uri')).toBe(false);
    expect(isValidVapidSubject('https://user:pass@example.com')).toBe(false);
  });
});
