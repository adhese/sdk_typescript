import { mockServer } from 'server-mocking';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
// eslint-disable-next-line ts/naming-convention
import MatchMediaMock from 'vitest-matchmedia-mock';

beforeAll(() => {
  mockServer.listen();
});
beforeEach(() => {
  const intersectionObserverMock = vi.fn(() => ({
    disconnect: vi.fn(),
    observe: vi.fn(),
    takeRecords: vi.fn(),
    unobserve: vi.fn(),
  }));

  vi.stubGlobal('IntersectionObserver', intersectionObserverMock);

  const resizeObserverMock = vi.fn(() => ({
    disconnect: vi.fn(),
    observe: vi.fn(),
    takeRecords: vi.fn(),
    unobserve: vi.fn(),
  }));

  vi.stubGlobal('ResizeObserver', resizeObserverMock);
});
afterEach(() => {
  mockServer.resetHandlers();
});
afterAll(() => {
  mockServer.close();
});

// Tests for server code run in the `node` environment, which has no `window` to mock `matchMedia` on.
if (typeof window !== 'undefined') {
  const mediaQueryMock = new MatchMediaMock();

  beforeEach(() => {
    mediaQueryMock.useMediaQuery('(max-width: 1025px)');
  });

  afterEach(() => {
    mediaQueryMock.clear();
  });

  afterAll(() => {
    mediaQueryMock.destroy();
  });
}
