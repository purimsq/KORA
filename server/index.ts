import "dotenv/config";
import dns from "node:dns";
import net from "node:net";
import express, { type Request, Response, NextFunction } from "express";

// Prefer IPv4 DNS results so external medical/web grounding APIs connect without IPv6 stalls
dns.setDefaultResultOrder("ipv4first");
net.setDefaultAutoSelectFamilyAttemptTimeout?.(400);
import { registerRoutes } from "./routes";
import { koraSessionMiddleware } from "./userSession";
import { setupVite, serveStatic, log } from "./vite";

const app = express();
// Increase body size limit to 50MB (in bytes) and parameter limit
app.use(express.json({ limit: 52428800 }));
app.use(express.urlencoded({ extended: false, limit: 52428800, parameterLimit: 50000 }));
app.use("/api", koraSessionMiddleware);

// Debug middleware to log request size
app.use((req, res, next) => {
  if (req.method === 'POST' && req.path === '/api/downloads') {
    const contentLength = req.get('content-length');
    console.log(`[DEBUG] POST /api/downloads Content-Length: ${contentLength} bytes`);
  }
  next();
});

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

      log(logLine);
    }
  });

  next();
});

(async () => {
  const server = await registerRoutes(app);

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = process.env.PORT || 5000;
  // On Windows, binding to 0.0.0.0 or using reusePort can fail with ENOTSUP.
  // Bind only to the port (or to 127.0.0.1) and omit reusePort.
  server.listen(port, () => {
    log(`serving on port ${port}`);
  });
})();
