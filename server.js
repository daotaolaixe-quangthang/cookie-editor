const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");
const { forwardChromeDevTools, listDevices, validatePort } = require("./lib/adb");
const {
  buildContext,
  cookieFromAddArgs,
  filterCookies,
  formatCookies,
  maskCookie,
  parseInput,
} = require("./lib/cookie-formats");
const { deleteCookie, getAllCookies, setCookies, withClient } = require("./lib/cdp-client");

const HOST = "127.0.0.1";
const PUBLIC_DIR = path.join(__dirname, "public");
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendText(res, status, text, contentType = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
  });
  res.end(text);
}

function sanitizeError(error) {
  return String(error && error.message ? error.message : error || "Lỗi không xác định.").slice(0, 1000);
}

function parseBool(value) {
  return value === true || value === "1" || value === "true" || value === "yes" || value === "on";
}

function contextFromObject(input = {}) {
  return buildContext({
    host: input.host || "127.0.0.1",
    port: input.port || 9222,
    domain: input.domain || "x.com",
    url: input.url,
    path: input.path || "/",
    allDomains: input.allDomains,
  });
}

function contextFromUrl(url) {
  return contextFromObject({
    host: url.searchParams.get("host") || "127.0.0.1",
    port: url.searchParams.get("port") || "9222",
    domain: url.searchParams.get("domain") || "x.com",
    url: url.searchParams.get("url") || undefined,
    path: url.searchParams.get("path") || "/",
  });
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  const limit = 20 * 1024 * 1024;

  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("Request body quá lớn.");
    chunks.push(chunk);
  }

  if (!chunks.length) return {};

  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  return JSON.parse(text);
}

function publicPathFromRequest(requestPath) {
  const relativePath = requestPath === "/" ? "index.html" : decodeURIComponent(requestPath.slice(1));
  const filePath = path.resolve(PUBLIC_DIR, relativePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    throw new Error("Đường dẫn static không hợp lệ.");
  }

  return filePath;
}

function serveStatic(req, res, requestPath) {
  let filePath;

  try {
    filePath = publicPathFromRequest(requestPath);
  } catch (err) {
    sendText(res, 400, sanitizeError(err));
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      sendText(res, 404, "Not found");
      return;
    }

    const contentType = MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": data.length,
      "Cache-Control": "no-store",
    });
    res.end(data);
  });
}

async function apiListCookies(url) {
  const context = contextFromUrl(url);
  const options = {
    allDomains: parseBool(url.searchParams.get("allDomains")),
  };
  const showValues = parseBool(url.searchParams.get("showValues"));

  return withClient(context, async client => {
    const cookies = filterCookies(await getAllCookies(client), context, options);
    return {
      ok: true,
      count: cookies.length,
      cookies: showValues ? cookies : cookies.map(maskCookie),
    };
  });
}

async function apiImportCookies(body) {
  const context = contextFromObject(body);
  const format = body.format || "auto";
  const text = String(body.text || "");
  const cookies = parseInput(text, format, context);

  if (body.dryRun) {
    return {
      ok: true,
      dryRun: true,
      parsed: cookies.length,
      cookies: cookies.map(maskCookie),
    };
  }

  return withClient(context, async client => {
    const result = await setCookies(client, cookies);
    return {
      ok: result.failed === 0,
      parsed: cookies.length,
      imported: result.ok,
      failed: result.failed,
    };
  });
}

async function apiExportCookies(body) {
  const context = contextFromObject(body);
  const format = body.format || "json";
  const options = {
    allDomains: Boolean(body.allDomains),
  };

  return withClient(context, async client => {
    const cookies = filterCookies(await getAllCookies(client), context, options);
    return {
      ok: true,
      count: cookies.length,
      format,
      text: formatCookies(cookies, format, true),
    };
  });
}

async function apiAddCookie(body) {
  const context = contextFromObject(body);
  const cookie = cookieFromAddArgs(body, context);

  if (body.dryRun) {
    return {
      ok: true,
      dryRun: true,
      cookie: maskCookie(cookie),
    };
  }

  return withClient(context, async client => {
    const result = await setCookies(client, [cookie]);
    return {
      ok: result.failed === 0,
      added: result.ok,
      failed: result.failed,
    };
  });
}

async function apiDeleteCookie(body) {
  const context = contextFromObject(body);
  const name = String(body.name || "");
  if (!name) throw new Error("Thiếu tên cookie.");

  return withClient(context, async client => {
    const cookies = filterCookies(await getAllCookies(client), context, body).filter(cookie => {
      if (cookie.name !== name) return false;
      if (body.domain && cookie.domain !== body.domain) return false;
      if (body.path && cookie.path !== body.path) return false;
      return true;
    });

    if (body.dryRun) {
      return { ok: true, dryRun: true, matched: cookies.length };
    }

    let deleted = 0;

    for (const cookie of cookies) {
      await deleteCookie(client, cookie);
      deleted++;
    }

    return { ok: true, deleted };
  });
}

async function apiDeleteAllCookies(body) {
  if (!body.confirm) throw new Error("Delete all cần confirm=true.");

  const context = contextFromObject(body);

  return withClient(context, async client => {
    const cookies = filterCookies(await getAllCookies(client), context, body);

    if (body.dryRun) {
      return { ok: true, dryRun: true, matched: cookies.length };
    }

    let deleted = 0;

    for (const cookie of cookies) {
      await deleteCookie(client, cookie);
      deleted++;
    }

    return { ok: true, deleted };
  });
}

async function handleApi(req, res, url) {
  try {
    if (req.method === "GET" && url.pathname === "/api/devices") {
      sendJson(res, 200, { ok: true, devices: await listDevices() });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/adb/forward") {
      const body = await readBody(req);
      const port = validatePort(body.port || 9222);
      sendJson(res, 200, { ok: true, forward: await forwardChromeDevTools(body.deviceId, port) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/cookies") {
      sendJson(res, 200, await apiListCookies(url));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/cookies/import") {
      sendJson(res, 200, await apiImportCookies(await readBody(req)));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/cookies/export") {
      sendJson(res, 200, await apiExportCookies(await readBody(req)));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/cookies/add") {
      sendJson(res, 200, await apiAddCookie(await readBody(req)));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/cookies/delete") {
      sendJson(res, 200, await apiDeleteCookie(await readBody(req)));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/cookies/delete-all") {
      sendJson(res, 200, await apiDeleteAllCookies(await readBody(req)));
      return;
    }

    sendJson(res, 404, { ok: false, error: "API không tồn tại." });
  } catch (err) {
    sendJson(res, 400, { ok: false, error: sanitizeError(err) });
  }
}

function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, `http://${HOST}`);

    if (url.pathname.startsWith("/api/")) {
      handleApi(req, res, url);
      return;
    }

    serveStatic(req, res, url.pathname);
  });
}

function startServer(options = {}) {
  const listenPort = validatePort(options.listenPort || process.env.PORT || 3000);
  const server = createServer();

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, HOST, () => {
      console.log(`Cookie-Editor GUI đang chạy tại http://${HOST}:${listenPort}`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  startServer().catch(err => {
    console.error("Lỗi:", sanitizeError(err));
    process.exit(1);
  });
}

module.exports = {
  createServer,
  startServer,
};
