/**
 * Supabase Storage over its REST API (no SDK needed).
 * The bucket must be public: customers' apps load pictures straight from it.
 */
function encodeKey(key) {
  return key.split("/").map(encodeURIComponent).join("/");
}

function apiKeyHeaders(apiKey) {
  const headers = { apikey: apiKey };
  // New opaque keys are API keys, not JWTs: do not put them in a Bearer header.
  // Legacy service_role keys are JWTs and continue to work in both headers.
  if (!apiKey.startsWith("sb_secret_")) headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

module.exports = function supabaseDriver({ url, apiKey, bucket }) {
  const base = `${url.replace(/\/+$/, "")}/storage/v1/object`;
  const auth = apiKeyHeaders(apiKey);

  async function call(method, key, options = {}) {
    const response = await fetch(`${base}/${encodeURIComponent(bucket)}/${encodeKey(key)}`, {
      method,
      ...options,
      headers: { ...auth, ...options.headers },
    });
    if (!response.ok) {
      // The provider's reply can hold internal details: log it, never send it to the client.
      const detail = await response.text().catch(() => "");
      throw new Error(`Supabase Storage ${method} failed (${response.status}): ${detail.slice(0, 300)}`);
    }
  }

  return {
    upload: ({ key, body, contentType }) =>
      call("POST", key, {
        body,
        // Keys are never reused, so files can be cached for a long time.
        headers: { "Content-Type": contentType, "Cache-Control": "max-age=31536000", "x-upsert": "false" },
      }),
    remove: (key) => call("DELETE", key),
    publicUrl: (key) => `${base}/public/${encodeURIComponent(bucket)}/${encodeKey(key)}`,
  };
};

module.exports.apiKeyHeaders = apiKeyHeaders;
