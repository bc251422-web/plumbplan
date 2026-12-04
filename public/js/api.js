// Thin fetch wrapper for the PlumbPlan API.
const API = {
  async request(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options
    });
    if (res.status === 204) return null;
    let data = null;
    try { data = await res.json(); } catch (_) { /* no body */ }
    if (!res.ok) {
      const msg = data && (data.error || (data.errors && data.errors.join('; ')));
      throw new Error(msg || `Request failed (${res.status})`);
    }
    return data;
  },
  get: (url) => API.request(url),
  post: (url, body) => API.request(url, { method: 'POST', body: JSON.stringify(body) }),
  put: (url, body) => API.request(url, { method: 'PUT', body: JSON.stringify(body) }),
  patch: (url, body) => API.request(url, { method: 'PATCH', body: JSON.stringify(body) }),
  del: (url) => API.request(url, { method: 'DELETE' })
};
