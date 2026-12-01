import { generateName } from '@adhese/sdk-shared';
import { requestPreviews } from './requestAds/requestAds.preview';
import { type AdheseAd, parseResponse } from './requestAds/requestAds.schema';
import { parseParameters } from './requestAds/requestAds.utils';

const maximumPreviewRequests = 10;

export type FetchAdsSlot = {
  format: string;
  slot?: string;
  parameters?: Record<string, string | ReadonlyArray<string>>;
};

type FetchAdsOptionsBase = {
  /**
   * The account name for the Adhese API
   */
  account: string;
  /**
   * The location/page identifier
   */
  location: string;
  /**
   * Array of slot configurations to fetch ads for
   */
  slots: ReadonlyArray<FetchAdsSlot>;
  /**
   * Request timeout in milliseconds. If the request takes longer than this,
   * an empty array is returned to prevent blocking page load.
   * Set to 0 or undefined for no timeout.
   */
  timeout?: number;
  /**
   * The URL of the incoming page request. When it contains `adhesePreviewCreativeId` parameters, the matching preview
   * creatives replace the ads of the slots with the same format, like the client SDK does.
   */
  url?: string | URL;
  /**
   * The host to request preview creatives from.
   * @default `https://${account}.preview.adhese.eu`
   */
  previewHost?: string;
};

type FetchAdsOptionsPost = FetchAdsOptionsBase & {
  /**
   * Use POST request (default). Supports global parameters.
   */
  requestType?: 'POST';
  /**
   * Global parameters to send with the request. Only available with POST.
   */
  parameters?: Record<string, string | ReadonlyArray<string>>;
};

type FetchAdsOptionsGet = FetchAdsOptionsBase & {
  /**
   * Use GET request. More limited - does not support global parameters.
   */
  requestType: 'GET';
};

export type FetchAdsOptions = FetchAdsOptionsPost | FetchAdsOptionsGet;

function toMap<T>(record: Record<string, T>): Map<string, T> {
  return new Map(Object.entries(record));
}

async function fetchWithPost(
  options: FetchAdsOptionsPost,
  signal?: AbortSignal,
): Promise<Response> {
  const host = `https://${options.account}.ads.adhese.eu`;

  const payload = {
    slots: options.slots.map(slot => ({
      slotname: generateName(options.location, slot.format, slot.slot),
      parameters: slot.parameters
        ? parseParameters(toMap(slot.parameters))
        : undefined,
    })),
    parameters: options.parameters
      ? parseParameters(toMap(options.parameters))
      : undefined,
  };

  return fetch(`${new URL(host).href}json`, {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: {
      // eslint-disable-next-line ts/naming-convention
      'content-type': 'application/json',
    },
    signal,
  });
}

async function fetchWithGet(
  options: FetchAdsOptionsGet,
  signal?: AbortSignal,
): Promise<Response> {
  const host = `https://${options.account}.ads.adhese.eu`;
  const slotNames = options.slots
    .map(slot => generateName(options.location, slot.format, slot.slot))
    .join('/sl');

  return fetch(`${host}/json/sl${slotNames}`, {
    method: 'GET',
    headers: {
      // eslint-disable-next-line ts/naming-convention
      'content-type': 'application/json',
    },
    signal,
  });
}

/**
 * Replace the ad of every requested slot with the preview creative of the same format, like `requestAds` does on the
 * client. Slots without a matching preview keep their regular ad.
 */
function mergePreviews(
  options: FetchAdsOptions,
  ads: ReadonlyArray<AdheseAd>,
  previews: ReadonlyArray<AdheseAd>,
): ReadonlyArray<AdheseAd> {
  const previewsBySlotName = new Map(options.slots.flatMap((slot) => {
    const preview = previews.find(item => item.adType === slot.format);

    return preview ? [[generateName(options.location, slot.format, slot.slot), preview] as const] : [];
  }));
  const slotNamesWithAd = new Set(ads.map(ad => ad.slotName));

  const adsWithPreviews = ads.map((ad) => {
    const preview = previewsBySlotName.get(ad.slotName);

    return preview ? { ...preview, slotName: ad.slotName } : ad;
  });
  const previewsForSlotsWithoutAd = [...previewsBySlotName]
    .filter(([slotName]) => !slotNamesWithAd.has(slotName))
    .map(([slotName, preview]) => ({ ...preview, slotName }));

  return [...adsWithPreviews, ...previewsForSlotsWithoutAd];
}

/**
 * Fetch ads from the Adhese API. This function can be used on the server (Node.js)
 * to pre-fetch ad data for SSR/hydration.
 *
 * @example
 * ```typescript
 * import { fetchAds } from '@adhese/sdk/server';
 *
 * // In a Next.js Server Component or getServerSideProps
 * const ads = await fetchAds({
 *   account: 'demo',
 *   location: 'homepage',
 *   slots: [{ format: 'leaderboard' }],
 *   timeout: 2000, // Don't block page load for more than 2 seconds
 * });
 *
 * // Use ads[0].width and ads[0].height to reserve space and prevent layout shift
 * ```
 */
export async function fetchAds(
  options: FetchAdsOptions,
): Promise<ReadonlyArray<AdheseAd>> {
  let signal: AbortSignal | undefined;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  if (options.timeout && options.timeout > 0) {
    const controller = new AbortController();
    ({ signal } = controller);
    timeoutId = setTimeout(() => {
      controller.abort();
    }, options.timeout);
  }

  try {
    const [response, previews] = await Promise.all([
      options.requestType === 'GET'
        ? fetchWithGet(options, signal)
        : fetchWithPost(options, signal),
      options.url
        ? requestPreviews(
            options.previewHost ?? `https://${options.account}.preview.adhese.eu`,
            {
              url: options.url,
              signal,
              maxPreviews: maximumPreviewRequests,
            },
          )
        : [],
    ]);

    if (!response.ok) {
      throw new Error(
        `Failed to fetch ads: ${response.status} ${response.statusText}`,
      );
    }

    const data = await response.json();
    const ads = parseResponse(data);

    if (previews.length === 0)
      return ads;

    return mergePreviews(options, ads, previews);
  }
  catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return [];
    }
    throw error;
  }
  finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}
