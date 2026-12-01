import type { CommerceConfig } from '../shared/config';
import { getConsent } from '../shared/consent';
import { getTargetCodes, getTargets } from '../shared/context';
import { identityAllowed } from '../shared/identity';
import { buildAdPostRequest, deviceParams } from '../shared/request';

export const insightsLocation = 'ac_insights';
export const insightsFormat = 'pixel';

export type InsightsEvent = 'add_to_cart' | 'begin_checkout';

export const insightsEvents: ReadonlyArray<InsightsEvent> = ['add_to_cart', 'begin_checkout'];

export const maxSkusPerEvent = 5;
export const maxCartSkus = 20;
const maxCustomerGroupLength = 100;
const checkoutDebounceMs = 1500;

/**
 * A usable catalog ID: not empty, at most 255 characters, no whitespace or path/query characters.
 */
export function isSku(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.length <= 255 && !/[\s/?#]/.test(value);
}

/**
 * Private shopper context from the platform: the SKUs in the cart (`cs`) and the customer group (`cg`).
 */
export type InsightsContext = {
  cartSkus?: ReadonlyArray<unknown>;
  customerGroup?: unknown;
};

export type Insights = {
  /**
   * Customer identity for the `mi` target, set by the platform or the customer-data bridge.
   */
  identity?: string;
  /**
   * Cart SKUs and customer group, sent as `cs` and `cg` on every request. Invalid values are dropped.
   */
  setContext(context: InsightsContext): void;
  pageView(): Promise<void>;
  /**
   * Count an event on the page view's location and format, told apart by the `ev` target. One request per SKU (at most
   * 5; none without a valid SKU), a checkout start is counted once per 1.5 seconds.
   */
  track(event: InsightsEvent, skus?: ReadonlyArray<unknown> | string): void;
};

/**
 * One counted request per page view, add to cart and checkout start, always on the never-booked `pixel` format of the
 * fixed `ac_insights` location. It is a POST to `<host>/json` with a JSON body, like the SDK's own POST ad request.
 * Every request carries all the targets there are: the page targets (page type, category, search term, SKU), the cart
 * SKUs, the customer group, device, consent and, when set and allowed, the identity. An event adds `ev`, and an add to
 * cart replaces the page SKU with the SKU that was added. Nothing is rendered and the response is ignored. No cookies,
 * page URL or referrer. Same consent as the page view: nothing is sent without it.
 */
export function createInsights(config: CommerceConfig, plainFetch: typeof fetch, win: Window = window): Insights {
  const codes = getTargetCodes(config);
  const state: { identity?: string; cartSkus: ReadonlyArray<string>; customerGroup?: string } = { cartSkus: [] };
  let lastCheckout = 0;

  async function send(targets: Record<string, ReadonlyArray<string> | string>): Promise<void> {
    const consent = config.assumeConsent ? { granted: true, params: { tl: 'all' } } : await getConsent(win);
    if (!consent.granted)
      return;

    const context: Record<string, ReadonlyArray<string> | string> = {};
    if (state.cartSkus.length > 0)
      context[codes.cartSkus] = state.cartSkus;
    if (state.customerGroup)
      context[codes.customerGroup] = state.customerGroup;

    const parameters: Record<string, ReadonlyArray<string> | string> = {
      ...getTargets(config),
      ...context,
      ...targets,
      ...deviceParams(win),
      ...consent.params,
    };
    if (state.identity && identityAllowed(win))
      parameters[codes.identity] = state.identity;

    const request = buildAdPostRequest({
      account: config.account,
      host: config.host,
      location: insightsLocation,
      slots: [{ format: insightsFormat }],
      parameters,
    });
    plainFetch(request.url, {
      method: 'POST',
      body: request.body,
      // eslint-disable-next-line ts/naming-convention
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      credentials: 'omit',
    }).catch(() => {});
  }

  return {
    get identity(): string | undefined {
      return state.identity;
    },
    set identity(value: string | undefined) {
      state.identity = value;
    },
    setContext(context: InsightsContext): void {
      state.cartSkus = Array.isArray(context?.cartSkus) ? [...new Set(context.cartSkus.filter(isSku))].slice(0, maxCartSkus) : [];
      state.customerGroup = typeof context?.customerGroup === 'string' && context.customerGroup.trim() !== ''
        ? context.customerGroup.trim().slice(0, maxCustomerGroupLength)
        : undefined;
    },
    async pageView(): Promise<void> {
      await send({});
    },
    track(event: InsightsEvent, skus: ReadonlyArray<unknown> | string = []): void {
      if (!insightsEvents.includes(event))
        return;

      const base = { [codes.event]: event };
      const sendEvent = (targets: Record<string, string>): void => {
        send({ ...base, ...targets }).catch(() => {});
      };

      if (event === 'begin_checkout') {
        const now = Date.now();
        if (now - lastCheckout < checkoutDebounceMs)
          return;
        lastCheckout = now;
        sendEvent({});

        return;
      }

      const list = [...new Set((typeof skus === 'string' ? [skus] : skus).filter(isSku))].slice(0, maxSkusPerEvent);
      if (list.length === 0)
        sendEvent({});
      for (const sku of list)
        sendEvent({ [codes.sku]: sku });
    },
  };
}
