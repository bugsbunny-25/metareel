import { Image, type ImageProps, type ImageSource } from 'expo-image';
import { useState } from 'react';

import { endpoint, useSession } from '@/auth/session';
import { useEndpointState } from '@/net/endpoint';

/**
 * The source for an image served by metareel (disc pictures, format logos),
 * whose routes need the session: the current server's URL with the token,
 * or null when there is nothing to load (signed out, no URL) or this URL
 * failed.
 *
 * It follows the endpoint, so a switch between the home and public URL
 * re-renders with the new base; it caches by the server path, so both URLs
 * share one disk entry; and a failure hides the image only until the URL or
 * the endpoint's state changes (a re-probe on foreground or network change),
 * so one transient error doesn't hide it for good.
 */
export function useAuthenticatedSource(url: string | null | undefined): { source: ImageSource; onError: () => void } | null {
  const ep = useEndpointState(endpoint);
  const session = useSession();
  const [failed, setFailed] = useState<string | null>(null);
  // Endpoint.base() from the subscribed state, so a route change re-renders.
  const base = ep.route === 'home' && ep.homeUrl ? ep.homeUrl : ep.publicUrl;
  if (!url || !base) return null;
  const uri = `${base}${url}`;
  const attempt = `${uri}#${ep.checkedAt}`;
  if (failed === attempt) return null;
  const token = session.status === 'signedIn' ? session.session.token : null;
  return {
    source: { uri, cacheKey: url, headers: token ? { Authorization: `Bearer ${token}` } : undefined },
    onError: () => setFailed(attempt),
  };
}

/**
 * An image served by metareel (see useAuthenticatedSource). Renders
 * `fallback` (nothing by default) when there is no server or the load failed.
 */
export function AuthenticatedImage({ url, fallback = null, onError, ...rest }: Omit<ImageProps, 'source'> & { url: string | null | undefined; fallback?: React.ReactNode }) {
  const src = useAuthenticatedSource(url);
  if (!src) return fallback;
  return (
    <Image
      source={src.source}
      cachePolicy="disk"
      onError={(e) => {
        src.onError();
        onError?.(e);
      }}
      {...rest}
    />
  );
}
