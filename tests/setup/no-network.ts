// Unit tests must not touch the network. Tests that need fetch inject their own
// (e.g. vi.stubGlobal('fetch', ...) or a fetch parameter).
globalThis.fetch = (() => {
  throw new Error('Network access is blocked in unit tests. Inject a fake fetch.');
}) as typeof fetch;
