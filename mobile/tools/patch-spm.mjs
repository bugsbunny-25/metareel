// Runs after every npm install: works around three gaps in Expo SDK 59's Swift Package Manager support.
// With each SDK update, try `npx expo prebuild --platform ios --clean` without them (README, "Develop"),
// and delete this file and "postinstall" when all are fixed.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

// 1. expo-widgets and expo-app-intents ask for prebuilt headers of @expo/ui that aren't published ("no
//    precompiled ExpoUI (@expo/ui) is linked"). This points them at @expo/ui's own package, which the app
//    builds from source anyway. Paths are relative to where Expo links them:
//    ios/build/generated/autolinking/expo/direct/<package>.
const headers = [
  ['.package(path: "../ExpoUIHeaders")', '.package(path: "../@expo/ui")'],
  ['.product(name: "ExpoUIHeaders", package: "ExpoUIHeaders")', '.product(name: "ExpoUI", package: "ui")'],
];
// 2. A first prebuild lists the app's modules before it has noted which target is the app, and leaves out
//    the inline ones without a word: Siri would no longer learn new titles (app-intents/AppIntentsSetup.swift).
//    The app's target has the project's name. Check: ExpoModulesProvider.swift there names AppIntentsSetup.
const target = [
  [
    'const targetName = marker?.targetName ?? null;',
    "const targetName = marker?.targetName ?? (projects.length === 1 ? path.basename(projects[0], '.xcodeproj') : null);",
  ],
];
// 3. Some expo-location files use Core Location without importing it. Xcode 27 lets that pass, Xcode 26
//    (GitHub's macos-latest) doesn't: "cannot find type 'CLLocation' in scope".
const coreLocation = [['import ExpoModulesCore\n', 'import CoreLocation\nimport ExpoModulesCore\n']];

const patches = {
  'expo-widgets/Package.swift': headers,
  'expo-app-intents/Package.swift': headers,
  'expo/scripts/spm/app-target.js': target,
  'expo-location/ios/Convertibles+CLLocation.swift': coreLocation,
  'expo-location/ios/LocationAccuracy.swift': coreLocation,
  'expo-location/ios/LocationUtils.swift': coreLocation,
};

for (const [name, swaps] of Object.entries(patches)) {
  const file = new URL(`../node_modules/${name}`, import.meta.url);
  if (!existsSync(file)) continue;
  let text = readFileSync(file, 'utf8');
  for (const [from, to] of swaps) {
    if (text.includes(to)) continue;
    if (!text.includes(from)) {
      console.error(`patch-spm: ${name} changed and may no longer need its patch. See mobile/tools/patch-spm.mjs.`);
      process.exit(1);
    }
    text = text.replace(from, to);
  }
  writeFileSync(file, text);
}
