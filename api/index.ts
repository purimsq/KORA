import type { IncomingMessage, ServerResponse } from "node:http";
import { createKoraApp } from "../server/app";

const appReady = createKoraApp();

function normalizeVercelApiUrl(req: IncomingMessage) {
  const raw = req.url || "/";
  try {
    const parsed = new URL(raw, "http://localhost");
    const rewrittenPath = parsed.searchParams.get("__kora_path");
    if (rewrittenPath !== null) {
      parsed.searchParams.delete("__kora_path");
      const cleanSub = rewrittenPath.replace(/^\/+/, "");
      const qs = parsed.searchParams.toString();
      req.url = `/api${cleanSub ? `/${cleanSub}` : ""}${qs ? `?${qs}` : ""}`;
    }
  } catch {
    // keep raw url
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  normalizeVercelApiUrl(req);
  const { app } = await appReady;
  return (app as unknown as (r: IncomingMessage, s: ServerResponse) => unknown)(req, res);
}

