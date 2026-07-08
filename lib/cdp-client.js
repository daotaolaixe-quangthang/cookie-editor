const { cookieUrl, normalizeCookiePath } = require("./cookie-formats");

async function getJson(context, endpoint) {
  const response = await fetch(`http://${context.host}:${context.port}${endpoint}`, {
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error(`CDP HTTP ${response.status} khi gọi ${endpoint}.`);
  }

  return response.json();
}

function createCdpClient(webSocketDebuggerUrl) {
  let nextId = 1;
  let opened = false;
  const pending = new Map();
  const ws = new WebSocket(webSocketDebuggerUrl);

  const openedPromise = new Promise((resolve, reject) => {
    ws.addEventListener("open", () => {
      opened = true;
      resolve();
    }, { once: true });

    ws.addEventListener("error", event => {
      const err = new Error(event.message || "Không kết nối được CDP WebSocket.");
      if (!opened) reject(err);
      rejectPending(err);
    });

    ws.addEventListener("close", event => {
      const err = new Error(`CDP WebSocket đã đóng (${event.code || "unknown"}).`);
      if (!opened) reject(err);
      rejectPending(err);
    });
  });

  function rejectPending(err) {
    for (const { reject, timeout } of pending.values()) {
      clearTimeout(timeout);
      reject(err);
    }

    pending.clear();
  }

  ws.addEventListener("message", event => {
    let message;

    try {
      message = JSON.parse(String(event.data));
    } catch {
      return;
    }

    if (!message.id || !pending.has(message.id)) return;

    const request = pending.get(message.id);
    pending.delete(message.id);
    clearTimeout(request.timeout);

    if (message.error) {
      request.reject(new Error(message.error.message || JSON.stringify(message.error)));
      return;
    }

    request.resolve(message.result || {});
  });

  return {
    async send(method, params = {}) {
      await openedPromise;

      if (ws.readyState !== WebSocket.OPEN) {
        throw new Error("CDP WebSocket chưa mở.");
      }

      const id = nextId++;

      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout khi gọi ${method}.`));
        }, 15000);

        pending.set(id, { resolve, reject, timeout });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },

    close() {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    },
  };
}

function pickPageTarget(targets, context) {
  return targets.find(t => t.type === "page" && t.url && t.url.includes(context.cleanDomain)) ||
    targets.find(t => t.type === "page");
}

async function connect(context) {
  const targets = await getJson(context, "/json/list");
  const page = pickPageTarget(targets, context);

  if (!page || !page.webSocketDebuggerUrl) {
    throw new Error("Không tìm thấy tab Chrome/Chrome Android. Hãy mở browser trước.");
  }

  return {
    page,
    client: createCdpClient(page.webSocketDebuggerUrl),
  };
}

async function getAllCookies(client) {
  try {
    const result = await client.send("Storage.getCookies");
    return result.cookies || [];
  } catch {
    await client.send("Network.enable");
    const result = await client.send("Network.getAllCookies");
    return result.cookies || [];
  }
}

async function setCookies(client, cookies) {
  let ok = 0;
  let failed = 0;

  await client.send("Network.enable");

  for (const cookie of cookies) {
    try {
      const result = await client.send("Network.setCookie", cookie);

      if (result.success) {
        ok++;
      } else {
        failed++;
        console.warn(`Không import được cookie: ${cookie.name}`);
      }
    } catch (err) {
      failed++;
      console.warn(`Không import được cookie ${cookie.name}: ${err.message}`);
    }
  }

  if (failed === 0) return { ok, failed, usedBatch: false };

  try {
    await client.send("Storage.setCookies", { cookies });
    return { ok: cookies.length, failed: 0, usedBatch: true, fallbackUsed: true };
  } catch (batchErr) {
    return { ok, failed, usedBatch: false, batchError: batchErr.message };
  }
}

async function deleteCookie(client, cookie) {
  await client.send("Network.enable");

  const params = {
    name: cookie.name,
  };

  if (cookie.domain) {
    params.domain = cookie.domain;
    params.path = normalizeCookiePath(cookie.path || "/");
  } else {
    params.url = cookie.url || cookieUrl(cookie.domain, cookie.path, cookie.secure);
  }

  await client.send("Network.deleteCookies", params);
  return true;
}

async function withClient(context, callback) {
  const { client, page } = await connect(context);

  try {
    return await callback(client, page);
  } finally {
    client.close();
  }
}

module.exports = {
  connect,
  createCdpClient,
  deleteCookie,
  getAllCookies,
  getJson,
  pickPageTarget,
  setCookies,
  withClient,
};
