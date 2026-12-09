// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require('../../plugins/with-home-http.js');

test('cleartext is permitted to any host, with no per-host list', () => {
  const xml: string = plugin.networkSecurityXml();
  expect(xml).toContain('<base-config cleartextTrafficPermitted="true" />');
  expect(xml).not.toContain('<domain-config');
  expect(xml).not.toContain('cleartextTrafficPermitted="false"');
});
