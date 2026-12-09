/**
 * A session's label, as the web app's Settings shows it: the name the device
 * gave at sign-in (device_name), else "Chrome on macOS" from its user agent;
 * apps that aren't browsers show their own name.
 */
export function deviceLabel(s: { device_name?: string | null; user_agent?: string | null }): string {
  return s.device_name?.trim() || agentLabel(s.user_agent ?? '');
}

export function agentLabel(ua: string): string {
  if (!ua) return 'Unknown device';
  const os = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'macOS'
            : /Windows/.test(ua)
              ? 'Windows'
              : /Linux/.test(ua)
                ? 'Linux'
                : '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\//.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua) && /Version\//.test(ua)
            ? 'Safari'
            : '';
  if (browser) return os ? `${browser} on ${os}` : browser;
  return ua.split(/[\s/(]/)[0] || 'Unknown device';
}
