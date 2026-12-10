import { auth } from "@/lib/firebase";

export async function secureRequest<T>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const token = await auth.currentUser?.getIdToken(true);
  const response = await fetch("/api/secure", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status}).`);
  return body as T;
}
