import { closeDirectRoom, directRoomRequest } from "./direct.mjs";

const origin = location.origin;
export const directRooms = location.hostname.endsWith(".github.io");
export { closeDirectRoom };
const roomPattern = /^[2-9A-HJ-NP-Z]{8}$/;

export const validRoomCode = code => roomPattern.test(code);

export async function roomRequest(path, { token, data } = {}) {
  if (directRooms) return directRoomRequest(path, { token, data });
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (data) headers["Content-Type"] = "application/json";
  let response;
  let body;
  try {
    response = await fetch(`${origin}/api/rooms${path}`, {
      method: data ? "POST" : "GET",
      headers,
      body: data && JSON.stringify(data),
      signal: AbortSignal.timeout(8000),
    });
    body = await response.json();
  } catch {
    throw new Error("The room server is unreachable. Try again in a moment.");
  }
  if (!response.ok) {
    throw Object.assign(new Error(body.error || "The room request failed."), { status: response.status, state: body });
  }
  return body;
}
