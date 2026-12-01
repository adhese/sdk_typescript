import type { AdheseAd } from './requestAds.schema';
import { logger } from '../logger/logger';

export type RequestPreviewsOptions = {
  /**
   * The URL to detect preview objects in. Defaults to the current page URL, so it has to be passed when there is no
   * `window`, like on the server.
   */
  url?: string | URL;
  signal?: AbortSignal;
  maxPreviews?: number;
};

/**
 * Request preview ads for the given account. This function will only return items when there are preview objects in the
 * URL detected.
 */
export async function requestPreviews(
  previewHost: string,
  { url = window.location.href, signal, maxPreviews }: RequestPreviewsOptions = {},
): Promise<ReadonlyArray<AdheseAd>> {
  const previewCreativeIds = [...new Set(getPreviewObjects(url)
    .filter(previewObject => 'adhesePreviewCreativeId' in previewObject)
    .map(previewObject => previewObject.adhesePreviewCreativeId))]
    .slice(0, maxPreviews);
  const [list, parseResponse] = await Promise.all([
    Promise.allSettled(previewCreativeIds
      .map(async (previewCreativeId) => {
        const endpoint = new URL(`${previewHost}/creatives/preview/json/tag.do`);
        endpoint.searchParams.set('id', previewCreativeId);

        const response = await fetch(endpoint.href, {
          method: 'GET',
          headers: {
            accept: 'application/json',
          },
          signal,
        });

        if (!response.ok)
          return Promise.reject(new Error(`Failed to request preview ad with ID: ${previewCreativeId}`));

        return await response.json() as unknown;
      })),
    import('./requestAds.schema').then(module => module.parseResponse),
  ]);

  return parseResponse(list
    .filter((response): response is PromiseFulfilledResult<ReadonlyArray<Record<string, unknown>>> => {
      if (response.status === 'rejected') {
        logger.error(response.reason as string);
        return false;
      }
      return response.status === 'fulfilled';
    })
    .flatMap(response => response.value.map(item => ({
      ...item,
      preview: true,
    })))) as ReadonlyArray<AdheseAd>;
}

function getPreviewObjects(url: string | URL): ReadonlyArray<Record<string, string>> {
  const currentUrl = new URL(url);

  const previewObjects: Array<Record<string, string>> = [];
  let currentObject: Record<string, string> = {};

  for (const [key, value] of currentUrl.searchParams.entries()) {
    if (key === 'adhesePreviewCreativeId' && Object.keys(currentObject).length > 0) {
      previewObjects.push(currentObject);
      currentObject = {};
    }

    currentObject[key] = value;
  }

  if (Object.keys(currentObject).length > 0)
    previewObjects.push(currentObject);

  return previewObjects;
}
