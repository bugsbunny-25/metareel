import type { ConfigContext, ExpoConfig } from 'expo/config';

import pkg from './package.json';
import { versionCode } from './version.ts';

// The repo and every build are public: nothing secret and no server URL goes
// in here. The server is entered at sign-in. EAS_PROJECT_ID comes from
// `eas init` (see README); without it, OTA updates are simply off.
const projectId = process.env.EAS_PROJECT_ID;
// Android push (watchlist arrivals) goes through FCM, which needs the
// Firebase project's google-services.json; builds without it still work,
// they just can't register for push. Not committed: pass its path.
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
// One version for everything (version.ts): package.json carries it, set by
// `make version V=…` before a release, and the build numbers (iOS buildNumber,
// Android versionCode) come from it, so every later version is higher
// (eas.json reads them from here: appVersionSource local).
const version = pkg.version;
const build = versionCode(version);

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'metareel',
  slug: 'metareel',
  // The EAS project (expo.dev/accounts/bugsbunny-team/projects/metareel) is the
  // team's, not the signed-in user's; its ID comes from EAS_PROJECT_ID.
  owner: 'bugsbunny-team',
  version,
  scheme: 'metareel',
  platforms: ['ios', 'android'],
  orientation: 'default',
  userInterfaceStyle: 'automatic',
  icon: './assets/images/icon.png',
  backgroundColor: '#0b0b0c',
  ios: {
    bundleIdentifier: 'io.github.bugsbunny25.metareel',
    buildNumber: String(build),
    supportsTablet: true,
    // Native dependencies come through Swift Package Manager, not CocoaPods.
    useCocoaPods: false,
    icon: './assets/metareel.icon',
    // Only standard HTTPS (exempt), so App Store Connect doesn't ask about
    // export compliance for every TestFlight build.
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
    // Why the app's libraries use the APIs Apple asks a reason for. CocoaPods collected these from
    // every library; Swift packages don't, and Apple may miss the ones inside static libraries. After
    // adding a native library, compare with its PrivacyInfo.xcprivacy.
    privacyManifests: {
      NSPrivacyAccessedAPITypes: [
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults', NSPrivacyAccessedAPITypeReasons: ['CA92.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp', NSPrivacyAccessedAPITypeReasons: ['C617.1', '0A2A.1', '3B52.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime', NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
        { NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace', NSPrivacyAccessedAPITypeReasons: ['E174.1', '85F4.1'] },
      ],
    },
  },
  android: {
    package: 'io.github.bugsbunny25.metareel',
    versionCode: build,
    // One fixed (dark) icon: launchers don't redraw app icons when the theme
    // changes. The monochrome layer is the themed icon, which follows it.
    adaptiveIcon: {
      backgroundColor: '#0b0b0c',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: true,
    ...(googleServicesFile ? { googleServicesFile } : {}),
    // Only what the modules declare (no default storage or overlay permissions).
    permissions: [],
    // expo-secure-store adds these for biometric unlock, which the app doesn't use.
    // The rest come from the native template and aren't used.
    blockedPermissions: [
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ],
  },
  plugins: [
    'expo-router',
    'expo-asset',
    'expo-image',
    'expo-status-bar',
    // The splash follows the system: the reel on the light or the dark canvas.
    [
      'expo-splash-screen',
      {
        backgroundColor: '#f2f2f4',
        image: './assets/images/splash-icon-light.png',
        imageWidth: 76,
        dark: { backgroundColor: '#0b0b0c', image: './assets/images/splash-icon.png' },
        // Android 12 and 13 can crash in a custom exit animation when the app goes to the
        // background during it (issuetracker.google.com/242118185), so they use the system's.
        android: { exitAnimation: 'system-on-android-12-13' },
      },
    ],
    ['expo-secure-store', { faceIDPermission: false }],
    'expo-sqlite',
    [
      'expo-location',
      {
        // Foreground only: the position is used once, to list nearby cinemas.
        locationWhenInUsePermission: 'metareel uses your location when you log a film, to list the cinemas near you.',
        locationAlwaysAndWhenInUsePermission: false,
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        isIosBackgroundLocationEnabled: false,
        isAndroidBackgroundLocationEnabled: false,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    'expo-background-task',
    // Barcode scanning (adding discs) and photos of your discs; no audio.
    [
      'expo-camera',
      {
        cameraPermission: 'metareel uses the camera to scan the barcodes of your discs and photograph their covers.',
        microphonePermission: false,
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission: 'metareel lets you pick photos of your discs’ covers to add to your collection.',
        cameraPermission: 'metareel uses the camera to photograph the covers of your discs.',
        microphonePermission: false,
      },
    ],
    [
      'expo-sharing',
      {
        // Receive links (and text with a link) shared from other apps.
        ios: { enabled: true, activationRule: { supportsWebUrlWithMaxCount: 1, supportsText: true } },
        android: { enabled: true, singleShareMimeTypes: ['text/plain'] },
      },
    ],
    [
      'expo-notifications',
      {
        // Episode reminders are local (phase 6a); watchlist arrivals are
        // pushed by the server through Expo (phase 6b).
        icon: './assets/images/notification-icon.png',
        enableRemoteNotifications: true,
        color: '#0b0b0c',
        defaultChannel: 'episodes',
      },
    ],
    [
      'expo-widgets',
      {
        // Home screen widgets from GET /me/glance (phase 7), on both
        // platforms; the iOS lock screen gets Up next as an accessory. The
        // "Now showing" Live Activity needs no entry here.
        enableAndroid: true,
        // Needed for Android custom notifications ("Now showing"); on iOS it
        // adds the push entitlement expo-notifications uses anyway.
        enablePushNotifications: true,
        widgets: [
          {
            name: 'UpNext',
            displayName: 'Up next',
            description: 'The next episode of the shows you are watching, and what airs next.',
            ios: { supportedFamilies: ['systemSmall', 'systemMedium', 'accessoryRectangular', 'accessoryInline'] },
            android: { targetCellWidth: 2, targetCellHeight: 2 },
          },
          {
            name: 'BreakEven',
            displayName: 'Break-even',
            description: 'Your cinema plan this month against the films it takes to pay off.',
            ios: { supportedFamilies: ['systemSmall'] },
            android: { targetCellWidth: 2, targetCellHeight: 2 },
          },
        ],
      },
    ],
    // Siri and Shortcuts: the Swift in app-intents/ is compiled into the app itself (inlineModules below).
    'expo-app-intents',
    // Plain HTTP for the home-network address: local hosts on iOS, any host on Android.
    './plugins/with-home-http.js',
    // Fonts are embedded at build time, so text never waits on a font load.
    // The family name is the file name on Android and the font's PostScript
    // name on iOS: src/theme/index.ts maps the two (fonts).
    [
      'expo-font',
      {
        fonts: [
          './node_modules/@expo-google-fonts/source-serif-4/600SemiBold/SourceSerif4_600SemiBold.ttf',
          './node_modules/@expo-google-fonts/source-serif-4/700Bold/SourceSerif4_700Bold.ttf',
          './node_modules/@expo-google-fonts/source-sans-3/400Regular/SourceSans3_400Regular.ttf',
          './node_modules/@expo-google-fonts/source-sans-3/600SemiBold/SourceSans3_600SemiBold.ttf',
          './node_modules/@expo-google-fonts/source-sans-3/700Bold/SourceSans3_700Bold.ttf',
          './node_modules/@expo-google-fonts/barlow-condensed/800ExtraBold/BarlowCondensed_800ExtraBold.ttf',
          // Named after its PostScript name, so one name works on both.
          './assets/fonts/MotionPictureRatings.ttf',
        ],
      },
    ],
  ],
  runtimeVersion: { policy: 'fingerprint' },
  ...(projectId
    ? { updates: { url: `https://u.expo.dev/${projectId}` }, extra: { eas: { projectId } } }
    : {}),
  experiments: { typedRoutes: true, reactCompiler: true, inlineModules: { watchedDirectories: ['app-intents'] } },
});
