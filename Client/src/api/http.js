export const BASE_URL = import.meta.env.VITE_API_URL;

export const authHeaders = () => {
  const token = localStorage.getItem('token');
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
};

// Wakes the server up (Render's free plan sleeps when idle). Errors are ignored.
export const pingServer = () => fetch(`${BASE_URL}/health`).catch(() => {});

// Every REST call goes through here:
// - clear message when the server can't be reached (e.g. Render waking up)
// - if a logged-in user's token is rejected, log them out automatically
export const request = async (path, options = {}) => {
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...options,
      headers: { ...authHeaders(), ...(options.headers || {}) },
    });
  } catch {
    throw new Error('Cannot reach the server. It may be waking up — please try again in a few seconds.');
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    if (response.status === 401 && localStorage.getItem('token')) {
      window.dispatchEvent(new Event('auth:expired'));
    }
    throw new Error(data?.message || `Request failed (${response.status})`);
  }
  return data;
};