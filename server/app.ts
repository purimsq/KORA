import "dotenv/config";
import dns from "node:dns";
import net from "node:net";
import express, { type Request, Response, NextFunction } from "express";
import type { Server } from "http";
import { registerRoutes } from "./routes";
import { koraSessionMiddleware } from "./userSession";

// Prefer IPv4 DNS results so external medical/web grounding APIs connect without IPv6 stalls
dns.setDefaultResultOrder("ipv4first");
net.setDefaultAutoSelectFamilyAttemptTimeout?.(400);

export interface KoraAppBundle {
  app: express.Express;
  server: Server;
}

export async function createKoraApp(): Promise<KoraAppBundle> {
  const app = express();
  app.set("trust proxy", 1);

  // Increase body size limit to 50MB (in bytes) and parameter limit
  app.use(express.json({ limit: 52428800 }));
  app.use(express.urlencoded({ extended: false, limit: 52428800, parameterLimit: 50000 }));
  app.use("/api", koraSessionMiddleware);

  app.use((req, res, next) => {
    const start = Date.now();
    const path = req.path;
    let capturedJsonResponse: Record<string, any> | undefined = undefined;

    const originalResJson = res.json;
    res.json = function (bodyJson, ...args) {
      capturedJsonResponse = bodyJson;
      return originalResJson.apply(res, [bodyJson, ...args]);
    };

    res.on("finish", () => {
      const duration = Date.now() - start;
      if (path.startsWith("/api")) {
        let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
        if (capturedJsonResponse) {
          logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
        }
        if (logLine.length > 80) {
          logLine = logLine.slice(0, 79) + "…";
        }
        console.log(`${new Date().toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          second: "2-digit",
          hour12: true,
        })} [express] ${logLine}`);
      }
    });

    next();
  });

  const server = await registerRoutes(app);

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";
    if (!res.headersSent) {
      res.status(status).json({ message });
    }
    throw err;
  });

  return { app, server };
}

