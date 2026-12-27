// Local preview server that mirrors the production Nginx routing:
//   http://localhost:8080/                  -> company site (apps/company-site)
//   http://localhost:8080/pos/superadmin    -> POS app (apps/web-pos/dist)
//   http://localhost:8080/pos/<slug>        -> POS app (tenant route)
//   http://localhost:8080/apps/anfindustries/ -> ANF Industries app (apps/anf-industries/dist)
//   /apps/anfindustries/api/*, /pos/<slug>/api/*, /pos/<slug>/config, /webhooks/* -> cloud-api on port 4000
//
// Usage: npm run build (once), then: npm run preview:local

import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const companyDir = path.join(root, "apps", "company-site");
const posDir = path.join(root, "apps", "web-pos", "dist");
const anfDir = path.join(root, "apps", "anf-industries", "dist");
const PREVIEW_PORT = Number(process.env.PREVIEW_PORT ?? 8080);
const API_PORT = Number(process.env.API_PORT ?? 4000);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

function serveFile(res, filePath) {
  res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] ?? "application/octet-stream" });
  res.end(fs.readFileSync(filePath));
}

function serveSpa(res, baseDir, rel) {
  const candidate = path.normalize(path.join(baseDir, rel));
  if (candidate.startsWith(baseDir) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return serveFile(res, candidate);
  }
  return serveFile(res, path.join(baseDir, "index.html"));
}

function proxyToApi(req, res) {
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: API_PORT,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: `127.0.0.1:${API_PORT}` },
    },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => {
    res.writeHead(502, { "Content-Type": "text/plain" });
    res.end(`cloud-api is not reachable on port ${API_PORT}`);
  });
  req.pipe(upstream);
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url ?? "/", "http://localhost");

  if (pathname.startsWith("/api/") || pathname.startsWith("/webhooks/") || pathname.startsWith("/apps/anfindustries/api/") || /^\/pos\/[^/]+\/(api|config)/.test(pathname)) {
    return proxyToApi(req, res);
  }

  if (pathname === "/pos") {
    res.writeHead(301, { Location: "/pos/superadmin" });
    return res.end();
  }

  if (pathname.startsWith("/pos/")) {
    const rel = decodeURIComponent(pathname.slice("/pos/".length));
    return serveSpa(res, posDir, rel);
  }

  if (pathname === "/apps/anfindustries") {
    res.writeHead(301, { Location: "/apps/anfindustries/" });
    return res.end();
  }

  if (pathname.startsWith("/apps/anfindustries/")) {
    return serveSpa(res, anfDir, decodeURIComponent(pathname.slice("/apps/anfindustries/".length)));
  }

  const rel = decodeURIComponent(pathname.slice(1));
  return serveSpa(res, companyDir, rel);
});

if (!fs.existsSync(path.join(posDir, "index.html")) || !fs.existsSync(path.join(anfDir, "index.html"))) {
  console.error("POS or ANF build not found. Run `npm run build` first.");
  process.exit(1);
}

const cloudApiEntry = path.join(root, "apps", "cloud-api", "dist", "server.js");
if (!fs.existsSync(cloudApiEntry)) {
  console.error("cloud-api build not found. Run `npm run build` first.");
  process.exit(1);
}

const { buildApp } = await import(pathToFileURL(cloudApiEntry).href);
const api = buildApp();
await api.listen({ port: API_PORT, host: "127.0.0.1" });

server.listen(PREVIEW_PORT, "127.0.0.1", () => {
  console.log(`Company site : http://localhost:${PREVIEW_PORT}/`);
  console.log(`Super Admin  : http://localhost:${PREVIEW_PORT}/pos/superadmin`);
  console.log(`Restaurant   : http://localhost:${PREVIEW_PORT}/pos/<slug>`);
  console.log(`ANF          : http://localhost:${PREVIEW_PORT}/apps/anfindustries/`);
  console.log(`cloud-api    : http://127.0.0.1:${API_PORT}`);
});
