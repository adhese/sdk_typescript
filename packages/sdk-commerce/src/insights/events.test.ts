/* eslint-disable ts/explicit-function-return-type, ts/naming-convention */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInsights } from './events';

const endpoint = 'https://ads-demo.adhese.com/json';
const slots = [{ slotname: 'ac_insights-pixel' }];
const device = { dt: 'tablet', br: 'tablet' };
const flags = window as unknown as { adheseConsent?: boolean; adheseIdentityConsent?: boolean };

function setup(overrides: Record<string, unknown> = {}, consent = true) {
  window.matchMedia = ((query: string) => ({ matches: query.includes('1024') })) as typeof window.matchMedia;
  flags.adheseConsent = consent;
  const fetchMock = vi.fn().mockResolvedValue(new Response('[]'));
  const insights = createInsights({ mode: 'insights', account: 'demo', pageType: 'product', sku: 'S1', ...overrides } as never, fetchMock as never);
  const requests = () => fetchMock.mock.calls.map(([url, init]) => ({
    url: String(url),
    init: init as RequestInit,
    body: JSON.parse(String((init as RequestInit).body)) as { slots: unknown; parameters: Record<string, unknown> },
  }));

  return { insights, fetchMock, requests, parameters: () => requests().map(request => request.body.parameters) };
}

async function flush(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 5);
  });
}

afterEach(() => {
  vi.useRealTimers();
  flags.adheseIdentityConsent = undefined;
});

describe('request', () => {
  it('is a JSON POST to /json for the never-booked pixel format, without cookies', async () => {
    const { insights, requests } = setup();
    await insights.pageView();

    const [request] = requests();
    expect(request.url).toBe(endpoint);
    expect(request.init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'application/json' } });
    expect(request.body.slots).toEqual(slots);
  });
});

describe('page view', () => {
  it('sends the page targets, device and consent', async () => {
    const { insights, parameters } = setup();
    await insights.pageView();

    expect(parameters()).toEqual([{ pt: 'product', sk: 's1', ...device, tl: 'all' }]);
  });

  it('sends the category path and the search term on the page types that have them', async () => {
    const category = setup({ pageType: 'category', category: ['Men', 'Shoes'], sku: undefined });
    await category.insights.pageView();
    expect(category.parameters()).toEqual([{ pt: 'category', ct: ['men', 'shoes'], ...device, tl: 'all' }]);

    const search = setup({ pageType: 'search', searchTerm: 'Red Shoes', sku: undefined });
    await search.insights.pageView();
    expect(search.parameters()).toEqual([{ pt: 'search', kw: 'red_shoes', ...device, tl: 'all' }]);
  });

  it('adds the cart SKUs and the customer group', async () => {
    const { insights, parameters } = setup();
    insights.setContext({ cartSkus: ['A-1', 'B', 'A-1', 'bad sku', 4], customerGroup: ' Wholesale ' });
    await insights.pageView();

    expect(parameters()).toEqual([{ pt: 'product', sk: 's1', cs: ['a_1', 'b'], cg: 'wholesale', ...device, tl: 'all' }]);
  });

  it('sends at most 20 cart SKUs, and none for an empty or invalid cart', async () => {
    const many = setup();
    many.insights.setContext({ cartSkus: Array.from({ length: 30 }, (_, index) => `S${index}`) });
    await many.insights.pageView();
    expect(many.parameters()[0].cs).toHaveLength(20);

    const empty = setup();
    empty.insights.setContext({ cartSkus: [], customerGroup: '' });
    await empty.insights.pageView();
    expect(empty.parameters()[0]).not.toHaveProperty('cs');
    expect(empty.parameters()[0]).not.toHaveProperty('cg');
  });

  it('adds the identity', async () => {
    const { insights, parameters } = setup();
    insights.identity = 'a'.repeat(64);
    await insights.pageView();

    expect(parameters()[0]).toEqual({ pt: 'product', sk: 's1', ...device, tl: 'all', mi: 'a'.repeat(64) });
  });

  it('leaves the identity out when the storefront withholds it', async () => {
    const { insights, parameters } = setup();
    insights.identity = '42';
    flags.adheseIdentityConsent = false;
    await insights.pageView();

    expect(parameters()[0]).not.toHaveProperty('mi');
  });

  it('sends nothing without consent', async () => {
    const { insights, fetchMock } = setup({}, false);
    insights.setContext({ cartSkus: ['A'] });
    await insights.pageView();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('add to cart', () => {
  it('sends the event with all the page targets and the SKU that was added', async () => {
    const { insights, parameters } = setup({ category: ['Shoes'] });
    insights.setContext({ cartSkus: ['OLD'], customerGroup: 'General' });
    insights.track('add_to_cart', 'RED-SHOE');
    await flush();

    expect(parameters()).toEqual([{ pt: 'product', ct: ['shoes'], sk: 'red_shoe', cs: ['old'], cg: 'general', ev: 'add_to_cart', ...device, tl: 'all' }]);
  });

  it('sends one request per distinct valid SKU, at most five', async () => {
    const { insights, parameters } = setup();
    insights.track('add_to_cart', ['A', 'A', 'B', 'bad sku', 'C/D', '', 4, 'C', 'D', 'E', 'F', 'G']);
    await flush();

    expect(parameters().map(parameter => parameter.sk)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('is still counted without a SKU, once, with the page SKU', async () => {
    const { insights, parameters } = setup();
    insights.track('add_to_cart');
    insights.track('add_to_cart', ['not valid']);
    await flush();

    expect(parameters()).toEqual([
      { pt: 'product', sk: 's1', ev: 'add_to_cart', ...device, tl: 'all' },
      { pt: 'product', sk: 's1', ev: 'add_to_cart', ...device, tl: 'all' },
    ]);
  });

  it('includes the identity, and nothing without consent', async () => {
    const granted = setup();
    granted.insights.identity = '42';
    granted.insights.track('add_to_cart', 'A');
    await flush();
    expect(granted.parameters()[0]).toEqual({ pt: 'product', sk: 'a', ev: 'add_to_cart', ...device, tl: 'all', mi: '42' });

    const denied = setup({}, false);
    denied.insights.track('add_to_cart', 'A');
    await flush();
    expect(denied.fetchMock).not.toHaveBeenCalled();
  });
});

describe('checkout start', () => {
  it('is one request per 1.5 seconds, with all the targets', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { insights, parameters } = setup({ pageType: 'cart', sku: undefined });
    insights.setContext({ cartSkus: ['A', 'B'] });
    insights.track('begin_checkout');
    insights.track('begin_checkout');
    await flush();
    expect(parameters()).toEqual([{ pt: 'cart', cs: ['a', 'b'], ev: 'begin_checkout', ...device, tl: 'all' }]);

    vi.setSystemTime(Date.now() + 2000);
    insights.track('begin_checkout');
    await flush();
    expect(parameters()).toHaveLength(2);
  });

  it('ignores unknown events', async () => {
    const { insights, fetchMock } = setup();
    insights.track('purchase' as never, 'A');
    await flush();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses overridden target codes', async () => {
    const { insights, parameters } = setup({ targetCodes: { event: 'xx', sku: 'ss', cartSkus: 'cc' } });
    insights.setContext({ cartSkus: ['Z'] });
    insights.track('add_to_cart', 'A');
    await flush();

    expect(parameters()[0]).toEqual({ pt: 'product', ss: 'a', cc: ['z'], xx: 'add_to_cart', ...device, tl: 'all' });
  });
});
