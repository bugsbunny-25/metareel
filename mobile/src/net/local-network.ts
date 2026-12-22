import { PermissionsAndroid, Platform } from 'react-native';

// Android 17 (API 37) guards connections to the local network behind a
// runtime permission. Without it the home address can't be reached and the
// app simply keeps using the public server.
const ACCESS_LOCAL_NETWORK = 'android.permission.ACCESS_LOCAL_NETWORK';

/**
 * Asks for the permission if it's missing. `explain` shows why first when it was
 * refused before; leave it off for a launch, where the system then stops asking
 * by itself after two refusals.
 */
export async function ensureLocalNetworkAccess({ explain = true } = {}): Promise<boolean> {
  if (process.env.EXPO_OS !== 'android' || Number(Platform.Version) < 37) return true;
  const perm = ACCESS_LOCAL_NETWORK as Parameters<typeof PermissionsAndroid.request>[0];
  if (await PermissionsAndroid.check(perm)) return true;
  const reason = {
    title: 'Use your home network?',
    message: 'metareel can talk to your server directly while you are on your home network.',
    buttonPositive: 'Allow',
    buttonNegative: 'Not now',
  };
  const res = await PermissionsAndroid.request(perm, explain ? reason : undefined);
  return res === PermissionsAndroid.RESULTS.GRANTED;
}
