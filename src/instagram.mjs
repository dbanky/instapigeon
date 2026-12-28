// The few Instagram Graph API calls the service needs: who am I, create a media container (Instagram
// downloads the file from a public address), wait until it is processed, publish it.
//
// The access token travels in the request (POST body or query) and nowhere else: it is removed from
// every error message, so it cannot reach the log or the web page.

export class InstagramError extends Error {
  constructor(message, { code, retryable = false } = {}) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

export function createInstagram({ token, userId, apiBase, fetch = globalThis.fetch, timeoutMs = 120_000 }) {
  const redact = (value) => String(value).split(token).join('[token]');

  async function call(method, path, params = {}) {
    const body = new URLSearchParams({ ...params, access_token: token });
    const url = `${apiBase}/${path}`;
    let response;
    try {
      response = method === 'GET'
        ? await fetch(`${url}?${body}`, { signal: AbortSignal.timeout(timeoutMs) })
        : await fetch(url, { method, body, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw new InstagramError(`Instagram could not be reached: ${redact(error.cause?.message ?? error.message)}`, { retryable: true });
    }
    let data;
    try { data = await response.json(); } catch { data = null; }
    if (!response.ok || data?.error) {
      const e = data?.error ?? {};
      const message = e.error_user_msg || e.message || `HTTP ${response.status}`;
      throw new InstagramError(redact(message), { code: e.code, retryable: response.status >= 500 || e.is_transient === true });
    }
    return data;
  }

  const container = async (params) => (await call('POST', `${userId}/media`, params)).id;

  return {
    // { id, username }
    account: () => call('GET', userId, { fields: 'id,username' }),

    // Posts made through the API in the last 24 hours, and the limit: { used, limit } (null if unknown).
    async quota() {
      const data = await call('GET', `${userId}/content_publishing_limit`, { fields: 'quota_usage,config' });
      const row = data?.data?.[0];
      return row ? { used: row.quota_usage, limit: row.config?.quota_total ?? null } : null;
    },

    // `locationId` tags the post with a place: a photo, a carousel as a whole, a Reel. Instagram takes
    // none on a picture inside a carousel, and none on a Story.
    picture: ({ url, alt, caption, locationId, inCarousel = false }) => container({
      image_url: url,
      ...(alt && { alt_text: alt.slice(0, 1000) }),
      ...(inCarousel ? { is_carousel_item: 'true' } : { caption: caption ?? '', ...(locationId && { location_id: locationId }) }),
    }),
    carousel: ({ children, caption, locationId }) => container({ media_type: 'CAROUSEL', children: children.join(','), caption: caption ?? '', ...(locationId && { location_id: locationId }) }),
    reel: ({ url, caption, locationId }) => container({ media_type: 'REELS', video_url: url, caption: caption ?? '', share_to_feed: 'true', ...(locationId && { location_id: locationId }) }),
    story: ({ url, video }) => container({ media_type: 'STORIES', ...(video ? { video_url: url } : { image_url: url }) }),

    // Places a post can be tagged with, by name. To Instagram a location is a Facebook Page that has
    // an address or a position on the map; Pages without one are left out, because Instagram refuses
    // them. [{ id, name, where, link, verified }]
    async locations(query) {
      const data = await call('GET', 'pages/search', { q: query, fields: 'id,name,location,link,verification_status' });
      return (data?.data ?? []).filter((page) => page.id && page.location).map((page) => {
        const { street, city, state, country } = page.location;
        return {
          id: String(page.id),
          name: page.name ?? '',
          where: [street, city, state, country].filter(Boolean).join(', '),
          link: page.link ?? '',
          verified: page.verification_status === 'blue_verified',
        };
      });
    },

    // 'FINISHED', 'IN_PROGRESS', 'ERROR', 'EXPIRED' or 'PUBLISHED', with Instagram's own explanation.
    async state(containerId) {
      const data = await call('GET', containerId, { fields: 'status_code,status' });
      return { code: data.status_code, detail: data.status ?? '' };
    },

    publish: async (containerId) => (await call('POST', `${userId}/media_publish`, { creation_id: containerId })).id,

    // The address of the published post, or '' (Stories have none that lasts).
    async link(mediaId) {
      try { return (await call('GET', mediaId, { fields: 'permalink' })).permalink ?? ''; } catch { return ''; }
    },
  };
}
