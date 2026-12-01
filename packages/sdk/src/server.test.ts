// @vitest-environment node
// `fetchAds` runs on the server, so make sure it doesn't rely on browser APIs like `window` or `DOMParser`.
import { mockServer } from 'server-mocking';
import { describe, expect, it } from 'vitest';
import { fetchAds } from './server';

describe('fetchAds', () => {
  const baseOptions = {
    account: 'test',
    location: 'foo',
    slots: [
      { format: 'foo', slot: 'baz' },
      { format: 'bar', slot: 'baz' },
    ],
  };

  it('should return the regular ads when no url is given', async () => {
    const ads = await fetchAds(baseOptions);

    expect(ads).toHaveLength(2);
    for (const ad of ads) {
      expect(ad.tag).toBe('<a>foo</a>');
      expect(ad.preview).toBeFalsy();
    }
  });

  it('should return the regular ads when the url has no preview parameters', async () => {
    const ads = await fetchAds({
      ...baseOptions,
      url: 'https://foo.com/?bar=baz',
    });

    expect(ads).toHaveLength(2);
    expect(ads.every(ad => !ad.preview)).toBe(true);
  });

  it('should replace the ads of slots with a matching format by preview creatives', async () => {
    const ads = await fetchAds({
      ...baseOptions,
      url: 'https://foo.com/?adhesePreviewCreativeId=foo-bar&adheseCreativeTemplateId=foo-bar',
    });

    expect(ads).toHaveLength(2);

    const [fooAd, barAd] = ads;
    expect(fooAd.preview).toBe(true);
    expect(fooAd.tag).toBe('<a>preview</a>');
    expect(fooAd.slotName).toBe('foobaz-foo');

    expect(barAd.preview).toBeFalsy();
    expect(barAd.tag).toBe('<a>foo</a>');
  });

  it('should keep the regular ads when the preview request fails', async () => {
    const ads = await fetchAds({
      ...baseOptions,
      url: new URL('https://foo.com/?adhesePreviewCreativeId=fail'),
    });

    expect(ads).toHaveLength(2);
    expect(ads.every(ad => !ad.preview)).toBe(true);
  });

  it('should request each preview once and at most 10 previews', async () => {
    const requestedPreviewIds: Array<string | null> = [];
    function recordPreviewRequest({ request }: { request: Request }): void {
      const requestUrl = new URL(request.url);
      if (requestUrl.pathname.endsWith('/creatives/preview/json/tag.do'))
        requestedPreviewIds.push(requestUrl.searchParams.get('id'));
    }
    const previewIds = ['foo-bar', 'foo-bar', ...Array.from({ length: 20 }, (_, index) => `preview-${index}`)];
    const url = new URL('https://foo.com/');
    for (const previewId of previewIds)
      url.searchParams.append('adhesePreviewCreativeId', previewId);

    mockServer.events.on('request:start', recordPreviewRequest);
    await fetchAds({ ...baseOptions, url });
    mockServer.events.removeListener('request:start', recordPreviewRequest);

    expect(requestedPreviewIds).toEqual([...new Set(previewIds)].slice(0, 10));
  });

  it('should support previews with GET requests', async () => {
    const ads = await fetchAds({
      ...baseOptions,
      requestType: 'GET',
      url: 'https://foo.com/?adhesePreviewCreativeId=foo-bar',
    });

    expect(ads.find(ad => ad.preview)?.tag).toBe('<a>preview</a>');
  });
});
