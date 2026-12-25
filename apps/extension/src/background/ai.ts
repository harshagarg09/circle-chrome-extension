import { convertCurrency, ToolError } from "@circle/shared/agent";
import type { AiRunRequest, AiStreamEvent } from "@circle/shared/ai";
import { readSse } from "@circle/shared/sse";
import { API_URL } from "../config";
import { authedFetch } from "../library/auth";

const INSTALL_KEY = "circle.installId";

/** An anonymous id for this install, used for daily limits until the user signs in (phase 3). */
export async function installId(): Promise<string> {
  const got = (await chrome.storage.local.get(INSTALL_KEY))[INSTALL_KEY] as string | undefined;
  if (got) return got;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ [INSTALL_KEY]: id });
  return id;
}

const offline = { code: "network", message: "Can't reach Circle right now. Check your connection and try again." };

/** Content scripts stream AI answers through a port; the background makes the request (no page CORS rules apply). */
export function listenForAi() {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== "circle-ai") return;
    const abort = new AbortController();
    port.onDisconnect.addListener(() => abort.abort());
    const send = (e: AiStreamEvent) => {
      try {
        port.postMessage(e);
      } catch {
        abort.abort(); // the tab went away
      }
    };
    port.onMessage.addListener(async (msg: { type: string; request?: AiRunRequest; body?: unknown }) => {
      // "run": one action. "agent": one step of the agent, with the conversation so far.
      if (msg?.type !== "run" && msg?.type !== "agent") return;
      const path = msg.type === "agent" ? "/ai/agent" : "/ai/run";
      try {
        const init: RequestInit = {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Circle-Install": await installId() },
          body: JSON.stringify(msg.type === "agent" ? msg.body : msg.request),
          signal: abort.signal,
        };
        // Signed in: the account's plan and allowance apply. Otherwise this install's.
        const res = (await authedFetch(path, init)) ?? (await fetch(`${API_URL}${path}`, init));
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
          send({ event: "error", data: body?.error ?? offline });
          return;
        }
        for await (const e of readSse(res.body)) {
          send({ event: e.event, data: JSON.parse(e.data) } as AiStreamEvent);
        }
      } catch {
        if (!abort.signal.aborted) send({ event: "error", data: offline });
      }
    });
  });
}

/**
 * The agent's tools that need the network run here, not in the page: convert_currency asks
 * frankfurter.dev for the rate; search_web asks Circle's server. Each answers
 * { ok, result } or { ok: false, error } with a message the model can act on.
 */
export async function runNetworkTool(name: string, input: Record<string, unknown>, now?: AiRunRequest["now"]): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> {
  try {
    if (name === "convert_currency") return { ok: true, result: await convertCurrency(input, fetch) };
    if (name === "search_web") {
      const init: RequestInit = {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Circle-Install": await installId() },
        body: JSON.stringify({ query: input.query, now }),
      };
      const res = (await authedFetch("/ai/search", init)) ?? (await fetch(`${API_URL}/ai/search`, init));
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: { message: string } } | null;
      if (!body?.ok) return { ok: false, error: body?.error?.message ?? "The web search failed. Try once more, or answer without it." };
      const { ok: _ok, ...result } = body as Record<string, unknown>;
      return { ok: true, result };
    }
    return { ok: false, error: `There is no tool called "${name}".` };
  } catch (e) {
    return { ok: false, error: e instanceof ToolError ? e.message : "Couldn't reach the internet for that tool. Try once more, or answer without it." };
  }
}

/** Screenshot of just the selection, for charts and images. Max 1024 px wide, JPEG. */
export async function captureSelection(
  windowId: number,
  rect: { x: number; y: number; width: number; height: number },
  dpr: number,
): Promise<string | undefined> {
  if (rect.width < 4 || rect.height < 4) return undefined;
  const shot = await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
  const bitmap = await createImageBitmap(await (await fetch(shot)).blob());
  const sx = Math.max(0, Math.round(rect.x * dpr));
  const sy = Math.max(0, Math.round(rect.y * dpr));
  const sw = Math.min(bitmap.width - sx, Math.round(rect.width * dpr));
  const sh = Math.min(bitmap.height - sy, Math.round(rect.height * dpr));
  if (sw <= 0 || sh <= 0) return undefined;
  const scale = Math.min(1, 1024 / sw);
  const canvas = new OffscreenCanvas(Math.round(sw * scale), Math.round(sh * scale));
  canvas.getContext("2d")!.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(binary)}`;
}
