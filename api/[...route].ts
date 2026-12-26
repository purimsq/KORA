import type { IncomingMessage, ServerResponse } from "node:http";
import { createKoraApp } from "../server/app";

const appReady = createKoraApp();

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const { app } = await appReady;
  return (app as unknown as (r: IncomingMessage, s: ServerResponse) => unknown)(req, res);
}

