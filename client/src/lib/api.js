const API_BASE_URL = (
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_SOCKET_URL ||
  "http://localhost:3001"
).replace(/\/+$/, "");

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    const err = new Error(payload?.error || `Request failed (${response.status})`);
    err.status = response.status;
    throw err;
  }

  return payload.data;
}

export function createRoom({ username, roomName, roomCode, videoUrl }) {
  return request("/rooms", {
    method: "POST",
    body: JSON.stringify({ username, roomName, roomCode, videoUrl }),
  });
}

export function getRoom(roomCode) {
  return request(`/rooms/${encodeURIComponent(roomCode)}`);
}

export function updateRoomVideo(roomCode, videoUrl, hostToken) {
  return request(`/rooms/${encodeURIComponent(roomCode)}/video`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${hostToken}`,
    },
    body: JSON.stringify({ videoUrl }),
  });
}
