// Reanimated (Skeleton's pulse) runs its web implementation under Jest.
require('react-native-reanimated').setUpTests();
require('react-native-gesture-handler/jestSetup');
// RNGH 3.3 installs UI-runtime bindings via Worklets.getUIRuntimeHolder, which throws in Reanimated's web Jest mode.
jest.mock('react-native-gesture-handler/src/handlers/gestures/installUIRuntimeBindings', () => ({
  installUIRuntimeBindings: () => {},
}));
jest.mock('react-native-gesture-handler/lib/module/handlers/gestures/installUIRuntimeBindings', () => ({
  installUIRuntimeBindings: () => {},
}));
