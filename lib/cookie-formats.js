function getOptionValue(options, names, fallback) {
  for (const name of names) {
    if (options[name] !== undefined) return options[name];
  }

  return fallback;
}

function buildContext(options = {}) {
  const domain = String(getOptionValue(options, ["--domain", "domain"], "x.com"));
  const cleanDomain = domain.replace(/^\./, "");
  const host = String(getOptionValue(options, ["--host", "host"], "127.0.0.1"));
  const port = Number(getOptionValue(options, ["--port", "port"], "9222"));
  const cookiePath = normalizeCookiePath(getOptionValue(options, ["--path", "path"], "/"));

  return {
    host,
    port,
    domain,
    cleanDomain,
    url: String(getOptionValue(options, ["--url", "url"], `https://${cleanDomain}${cookiePath}`)),
    path: cookiePath,
  };
}

function splitCookieHeader(header) {
  const parts = [];
  let current = "";
  let inQuotes = false;
  let escapeNext = false;

  for (const ch of header) {
    if (escapeNext) {
      current += ch;
      escapeNext = false;
      continue;
    }

    if (ch === "\\") {
      current += ch;
      escapeNext = true;
      continue;
    }

    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }

    if (ch === ";" && !inQuotes) {
      parts.push(current.trim());
      current = "";
      continue;
    }

    current += ch;
  }

  if (current.trim()) parts.push(current.trim());
  return parts;
}

function unquote(value) {
  value = String(value ?? "").trim();

  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1);
  }

  return value;
}

function normalizeSameSiteForCdp(value) {
  if (value === undefined || value === null || value === "") return undefined;

  const normalized = String(value).toLowerCase().replace(/[\s_-]/g, "");

  if (normalized === "strict") return "Strict";
  if (normalized === "lax") return "Lax";
  if (normalized === "none" || normalized === "norestriction" || normalized === "no_restriction") return "None";
  if (normalized === "unspecified") return undefined;
  return undefined;
}

function normalizeSameSiteForCookieEditor(value) {
  if (value === undefined || value === null || value === "") return null;

  const normalized = String(value).toLowerCase().replace(/[\s_-]/g, "");

  if (normalized === "strict") return "strict";
  if (normalized === "lax") return "lax";
  if (normalized === "none" || normalized === "norestriction" || normalized === "no_restriction") return "no_restriction";
  return null;
}

function normalizeExpires(value) {
  if (value === undefined || value === null || value === "") return undefined;

  if (typeof value === "string") {
    const trimmed = value.trim();
    const numeric = Number(trimmed);

    if (Number.isFinite(numeric)) return normalizeExpires(numeric);

    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) return parsed / 1000;

    return undefined;
  }

  let expires = Number(value);
  if (!Number.isFinite(expires) || expires <= 0) return undefined;
  if (expires > 1_000_000_000_000) expires = expires / 1000;
  return expires;
}

function normalizeCookiePath(value) {
  const rawPath = String(value || "/").replace(/\\/g, "/");

  if (/^[A-Za-z]:\/Program Files\/Git\/?$/.test(rawPath)) return "/";
  if (rawPath.startsWith("/")) return rawPath;
  return `/${rawPath}`;
}

function cookieUrl(domain, cookiePath = "/", secure = true) {
  const host = String(domain || "").replace(/^\./, "");
  return `${secure ? "https" : "http"}://${host}${normalizeCookiePath(cookiePath)}`;
}

function isLikelyNetscape(text) {
  return /^\s*# Netscape HTTP Cookie File/m.test(text) || text.split(/\r?\n/).some(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") && !trimmed.startsWith("#HttpOnly_")) return false;
    return trimmed.split("\t").length === 7;
  });
}

function parseHeaderFormat(text, context) {
  const cookies = [];
  const cleanedHeader = text.replace(/^\s*Cookie\s*:\s*/i, "").replace(/\r?\n/g, " ");

  for (const part of splitCookieHeader(cleanedHeader)) {
    if (!part) continue;

    const eq = part.indexOf("=");

    if (eq <= 0) {
      console.warn(`Bỏ qua phần cookie không hợp lệ: ${part.slice(0, 80)}`);
      continue;
    }

    const name = part.slice(0, eq).trim();
    const value = unquote(part.slice(eq + 1));

    if (!name) continue;

    cookies.push({
      name,
      value,
      domain: context.domain,
      path: context.path,
      url: context.url,
      secure: true,
      httpOnly: false,
      sameSite: "None",
    });
  }

  if (!cookies.length) throw new Error("Không parse được cookie header nào.");
  return cookies;
}

function parseNetscapeFormat(text, context) {
  const cookies = [];
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    let current = line.trim();
    if (!current) continue;

    let httpOnly = false;

    if (current.startsWith("#HttpOnly_")) {
      httpOnly = true;
      current = current.slice("#HttpOnly_".length);
    } else if (current.startsWith("#")) {
      continue;
    }

    const parts = current.split("\t");
    if (parts.length !== 7) continue;

    const domain = parts[0] || context.domain;
    const hostOnly = parts[1].toLowerCase() === "false";
    const cookiePath = normalizeCookiePath(parts[2] || "/");
    const secure = parts[3].toLowerCase() === "true";
    const expires = normalizeExpires(parts[4]);
    const name = parts[5];
    const value = parts[6];

    if (!name) continue;

    const cookie = {
      name,
      value,
      path: cookiePath,
      secure,
      httpOnly,
      hostOnly,
    };

    if (hostOnly) {
      cookie.url = cookieUrl(domain, cookiePath, secure);
    } else {
      cookie.domain = domain;
      cookie.url = cookieUrl(domain, cookiePath, secure);
    }

    if (expires !== undefined) cookie.expires = expires;
    cookies.push(cookie);
  }

  if (!cookies.length) throw new Error("Không parse được cookie Netscape nào.");
  return cookies;
}

function parseJsonFormat(text, context) {
  const data = JSON.parse(text);
  const items = Array.isArray(data) ? data : Array.isArray(data.cookies) ? data.cookies : [data];

  return items.map((item, index) => {
    if (!item || typeof item !== "object") {
      throw new Error(`Cookie JSON ở vị trí ${index} không hợp lệ.`);
    }

    const name = item.name == null ? "" : String(item.name);
    if (!name) throw new Error(`Cookie JSON ở vị trí ${index} thiếu name.`);

    const domain = item.domain ? String(item.domain) : context.domain;
    const cookiePath = normalizeCookiePath(item.path || context.path);
    const secure = item.secure === undefined ? true : Boolean(item.secure);
    const hostOnly = Boolean(item.hostOnly);
    const cookie = {
      name,
      value: item.value == null ? "" : String(item.value),
      path: cookiePath,
      secure,
    };

    if (hostOnly) {
      cookie.url = item.url ? String(item.url) : cookieUrl(domain, cookiePath, secure);
    } else {
      cookie.domain = domain;
      cookie.url = cookieUrl(domain, cookiePath, secure);
    }

    const sameSite = normalizeSameSiteForCdp(item.sameSite);
    const expires = normalizeExpires(item.expirationDate ?? item.expires ?? item.expiration ?? item.expiry);

    if (sameSite) cookie.sameSite = sameSite;
    if (expires !== undefined && !item.session) cookie.expires = expires;
    if (item.httpOnly !== undefined) cookie.httpOnly = Boolean(item.httpOnly);

    return cookie;
  });
}

function parseInput(text, format, context) {
  const trimmed = text.trim();
  const selectedFormat = String(format || "auto").toLowerCase();

  if (!trimmed) throw new Error("File cookie rỗng.");

  if (selectedFormat === "json") return parseJsonFormat(trimmed, context);
  if (selectedFormat === "header" || selectedFormat === "headerstring") return parseHeaderFormat(trimmed, context);
  if (selectedFormat === "netscape") return parseNetscapeFormat(trimmed, context);
  if (selectedFormat !== "auto") throw new Error(`Format không hỗ trợ: ${format}.`);

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return parseJsonFormat(trimmed, context);
  if (isLikelyNetscape(trimmed)) return parseNetscapeFormat(trimmed, context);
  return parseHeaderFormat(trimmed, context);
}

function toCookieEditorCookie(cookie) {
  const expirationDate = normalizeExpires(cookie.expires ?? cookie.expirationDate ?? cookie.expiration);
  const session = cookie.session === undefined ? expirationDate === undefined : Boolean(cookie.session);
  const hostOnly = cookie.hostOnly === undefined ? !String(cookie.domain || "").startsWith(".") : Boolean(cookie.hostOnly);

  return {
    domain: cookie.domain || "",
    expirationDate: session ? null : expirationDate,
    hostOnly,
    httpOnly: Boolean(cookie.httpOnly),
    name: String(cookie.name || ""),
    path: normalizeCookiePath(cookie.path || "/"),
    sameSite: normalizeSameSiteForCookieEditor(cookie.sameSite),
    secure: Boolean(cookie.secure),
    session,
    storeId: null,
    value: String(cookie.value ?? ""),
  };
}

function formatJson(cookies, pretty = true) {
  const data = cookies.map(toCookieEditorCookie);
  return JSON.stringify(data, null, pretty ? 4 : 0);
}

function formatHeader(cookies) {
  return cookies.map(cookie => `${cookie.name}=${cookie.value ?? ""}`).join(";");
}

function formatNetscape(cookies) {
  const lines = [
    "# Netscape HTTP Cookie File",
    "# This file was generated by Cookie-Editor CDP CLI.",
    "# https://curl.se/docs/http-cookies.html",
    "",
  ];

  const oneDayFromNow = Math.floor(Date.now() / 1000) + 86400;

  for (const cookie of cookies) {
    const editorCookie = toCookieEditorCookie(cookie);
    const domainPrefix = editorCookie.httpOnly ? "#HttpOnly_" : "";
    const includeSubdomains = editorCookie.hostOnly ? "FALSE" : "TRUE";
    const secure = editorCookie.secure ? "TRUE" : "FALSE";
    const expires = editorCookie.session || !editorCookie.expirationDate ? oneDayFromNow : Math.floor(editorCookie.expirationDate);

    lines.push([
      `${domainPrefix}${editorCookie.domain}`,
      includeSubdomains,
      editorCookie.path,
      secure,
      expires,
      editorCookie.name,
      editorCookie.value,
    ].join("\t"));
  }

  return `${lines.join("\n")}\n`;
}

function formatCookies(cookies, format, pretty) {
  const selectedFormat = String(format || "json").toLowerCase();

  if (selectedFormat === "json") return formatJson(cookies, pretty);
  if (selectedFormat === "header" || selectedFormat === "headerstring") return formatHeader(cookies);
  if (selectedFormat === "netscape") return formatNetscape(cookies);
  throw new Error(`Format không hỗ trợ: ${format}.`);
}

function getCookieDomain(cookie) {
  if (cookie.domain) return String(cookie.domain);

  try {
    if (cookie.url) return new URL(cookie.url).hostname;
  } catch {
    return "";
  }

  return "";
}

function filterCookies(cookies, context, options = {}) {
  if (options["--all-domains"] || options.allDomains) return cookies;

  const cleanDomain = context.cleanDomain.toLowerCase();

  return cookies.filter(cookie => {
    const domain = getCookieDomain(cookie).replace(/^\./, "").toLowerCase();
    return domain === cleanDomain || domain.endsWith(`.${cleanDomain}`) || cleanDomain.endsWith(`.${domain}`);
  });
}

function cookieFromAddArgs(options, context) {
  const name = String(getOptionValue(options, ["--name", "name"], ""));
  if (!name) throw new Error("Thiếu --name.");

  const value = String(getOptionValue(options, ["--value", "value"], ""));
  const cookiePath = normalizeCookiePath(getOptionValue(options, ["--path", "path"], context.path));
  const secure = options["--no-secure"] ? false : getOptionValue(options, ["--secure", "secure"], true) !== false;
  const httpOnly = Boolean(getOptionValue(options, ["--http-only", "--httpOnly", "httpOnly"], false)) && !options["--no-http-only"];
  const sameSite = normalizeSameSiteForCdp(getOptionValue(options, ["--same-site", "--sameSite", "sameSite"], "None"));
  const expires = normalizeExpires(getOptionValue(options, ["--expires", "--expirationDate", "expires", "expirationDate"], undefined));
  const hostOnly = Boolean(getOptionValue(options, ["--host-only", "--hostOnly", "hostOnly"], false));
  const session = Boolean(getOptionValue(options, ["--session", "session"], false));

  const cookie = {
    name,
    value,
    path: cookiePath,
    secure,
    httpOnly,
  };

  if (sameSite) cookie.sameSite = sameSite;
  if (expires !== undefined && !session) cookie.expires = expires;

  if (hostOnly) {
    cookie.url = context.url;
  } else {
    cookie.domain = context.domain;
    cookie.url = cookieUrl(context.domain, cookiePath, secure);
  }

  return cookie;
}

function maskCookie(cookie) {
  return {
    ...cookie,
    value: cookie.value ? "[hidden]" : "",
  };
}

module.exports = {
  buildContext,
  cookieFromAddArgs,
  cookieUrl,
  filterCookies,
  formatCookies,
  formatHeader,
  formatJson,
  formatNetscape,
  getOptionValue,
  maskCookie,
  normalizeCookiePath,
  normalizeExpires,
  normalizeSameSiteForCdp,
  normalizeSameSiteForCookieEditor,
  parseHeaderFormat,
  parseInput,
  parseJsonFormat,
  parseNetscapeFormat,
  splitCookieHeader,
  toCookieEditorCookie,
};
