const state = {
  cookies: [],
  selectedKey: null,
  lastExportFormat: "json",
};

const els = {
  addCookieBtn: document.getElementById("addCookieBtn"),
  addExpires: document.getElementById("addExpires"),
  addHostOnly: document.getElementById("addHostOnly"),
  addHttpOnly: document.getElementById("addHttpOnly"),
  addName: document.getElementById("addName"),
  addPath: document.getElementById("addPath"),
  addSameSite: document.getElementById("addSameSite"),
  addSecure: document.getElementById("addSecure"),
  addSession: document.getElementById("addSession"),
  addValue: document.getElementById("addValue"),
  allDomainsInput: document.getElementById("allDomainsInput"),
  cdpHost: document.getElementById("cdpHost"),
  cdpPort: document.getElementById("cdpPort"),
  cookieCount: document.getElementById("cookieCount"),
  cookiesBody: document.getElementById("cookiesBody"),
  cookieText: document.getElementById("cookieText"),
  deleteAllBtn: document.getElementById("deleteAllBtn"),
  deleteSelectedBtn: document.getElementById("deleteSelectedBtn"),
  deviceSelect: document.getElementById("deviceSelect"),
  domainInput: document.getElementById("domainInput"),
  downloadExportBtn: document.getElementById("downloadExportBtn"),
  exportHeaderBtn: document.getElementById("exportHeaderBtn"),
  exportJsonBtn: document.getElementById("exportJsonBtn"),
  exportNetscapeBtn: document.getElementById("exportNetscapeBtn"),
  formatSelect: document.getElementById("formatSelect"),
  forwardBtn: document.getElementById("forwardBtn"),
  importBtn: document.getElementById("importBtn"),
  importFileInput: document.getElementById("importFileInput"),
  listBtn: document.getElementById("listBtn"),
  pathInput: document.getElementById("pathInput"),
  previewImportBtn: document.getElementById("previewImportBtn"),
  refreshDevicesBtn: document.getElementById("refreshDevicesBtn"),
  showValuesInput: document.getElementById("showValuesInput"),
  statusText: document.getElementById("statusText"),
  urlInput: document.getElementById("urlInput"),
};

const tabButtons = Array.from(document.querySelectorAll("[data-tab-target]"));
const tabPanels = Array.from(document.querySelectorAll("[data-tab-panel]"));

function setActiveTab(tabName) {
  const activePanel = tabPanels.find(panel => panel.dataset.tabPanel === tabName);
  if (!activePanel) return;

  for (const button of tabButtons) {
    const active = button.dataset.tabTarget === tabName;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  }

  for (const panel of tabPanels) {
    const active = panel.dataset.tabPanel === tabName;
    panel.classList.toggle("active", active);
    panel.hidden = !active;
  }
}

function setStatus(message, type = "") {
  els.statusText.textContent = message;
  els.statusText.parentElement.className = `statusbar ${type}`.trim();
}

function getSettings() {
  return {
    host: els.cdpHost.value.trim() || "127.0.0.1",
    port: Number(els.cdpPort.value || 9222),
    domain: els.domainInput.value.trim() || "x.com",
    url: els.urlInput.value.trim() || undefined,
    path: els.pathInput.value.trim() || "/",
    allDomains: els.allDomainsInput.checked,
  };
}

function queryString(params) {
  const search = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }

  return search.toString();
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
    method: options.method || "GET",
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json();

  if (!response.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }

  return data;
}

function cookieKey(cookie) {
  return [cookie.name, cookie.domain || "", cookie.path || "/"].join("");
}

function formatExpires(cookie) {
  if (cookie.session) return "session";
  if (!cookie.expires) return "";
  return new Date(cookie.expires * 1000).toLocaleString();
}

function renderCookies() {
  els.cookiesBody.textContent = "";
  els.cookieCount.textContent = `Cookies: ${state.cookies.length}`;

  for (const cookie of state.cookies) {
    const key = cookieKey(cookie);
    const row = document.createElement("tr");

    const selectCell = document.createElement("td");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "selectedCookie";
    radio.checked = state.selectedKey === key;
    radio.addEventListener("change", () => {
      state.selectedKey = key;
    });
    selectCell.appendChild(radio);

    row.appendChild(selectCell);
    row.appendChild(cell(cookie.name));
    row.appendChild(cell(cookie.value || "", "cookie-value"));
    row.appendChild(cell(cookie.domain || ""));
    row.appendChild(cell(cookie.path || "/"));
    row.appendChild(cell(cookie.secure ? "yes" : "no", cookie.secure ? "" : "muted"));
    row.appendChild(cell(cookie.httpOnly ? "yes" : "no", cookie.httpOnly ? "" : "muted"));
    row.appendChild(cell(cookie.sameSite || ""));
    row.appendChild(cell(formatExpires(cookie), "muted"));
    els.cookiesBody.appendChild(row);
  }
}

function cell(text, className = "") {
  const td = document.createElement("td");
  td.textContent = text;
  if (className) td.className = className;
  return td;
}

function selectedCookie() {
  if (!state.selectedKey) return null;
  return state.cookies.find(cookie => cookieKey(cookie) === state.selectedKey) || null;
}

async function loadDevices() {
  setStatus("Đang load adb devices...");
  const data = await api("/api/devices");
  els.deviceSelect.textContent = "";

  if (!data.devices.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Không thấy device";
    els.deviceSelect.appendChild(option);
    setStatus("Không thấy Android device qua adb.", "bad");
    return;
  }

  for (const device of data.devices) {
    const option = document.createElement("option");
    option.value = device.id;
    option.textContent = `${device.id} (${device.state})`;
    option.disabled = device.state !== "device";
    els.deviceSelect.appendChild(option);
  }

  setStatus(`Đã load ${data.devices.length} device.`, "good");
}

async function forwardDevice() {
  const deviceId = els.deviceSelect.value;
  if (!deviceId) throw new Error("Chưa chọn device.");

  setStatus("Đang forward CDP qua ADB...");
  const data = await api("/api/adb/forward", {
    method: "POST",
    body: {
      deviceId,
      port: Number(els.cdpPort.value || 9222),
    },
  });
  setStatus(`ADB forward OK: tcp:${data.forward.port}.`, "good");
}

async function listCookies() {
  const settings = getSettings();
  const params = {
    ...settings,
    showValues: els.showValuesInput.checked ? 1 : 0,
    allDomains: settings.allDomains ? 1 : 0,
  };
  setStatus("Đang list cookies...");
  const data = await api(`/api/cookies?${queryString(params)}`);
  state.cookies = data.cookies;
  state.selectedKey = null;
  renderCookies();
  setStatus(`Đã load ${data.count} cookie.`, "good");
  setActiveTab("cookies");
}

async function exportCookies(format) {
  state.lastExportFormat = format;
  setStatus(`Đang export ${format}...`);
  const data = await api("/api/cookies/export", {
    method: "POST",
    body: {
      ...getSettings(),
      format,
    },
  });
  els.cookieText.value = data.text;
  els.formatSelect.value = format;
  setStatus(`Đã export ${data.count} cookie dạng ${format}.`, "good");
  setActiveTab("import-export");
}

async function importCookies(dryRun) {
  const text = els.cookieText.value;
  if (!text.trim()) throw new Error("Chưa có nội dung import.");

  const format = els.formatSelect.value;
  setStatus(dryRun ? "Đang preview import..." : "Đang import cookies...");
  const data = await api("/api/cookies/import", {
    method: "POST",
    body: {
      ...getSettings(),
      text,
      format,
      dryRun,
    },
  });

  if (dryRun) {
    setStatus(`Preview OK: parse được ${data.parsed} cookie.`, "good");
    setActiveTab("import-export");
    return;
  }

  setStatus(`Import OK: ${data.imported} cookie, failed ${data.failed}.`, data.failed ? "bad" : "good");
  await listCookies();
}

async function addCookie() {
  const body = {
    ...getSettings(),
    name: els.addName.value.trim(),
    value: els.addValue.value,
    path: els.addPath.value.trim() || "/",
    secure: els.addSecure.checked,
    httpOnly: els.addHttpOnly.checked,
    sameSite: els.addSameSite.value,
    session: els.addSession.checked,
    hostOnly: els.addHostOnly.checked,
    expires: els.addExpires.value.trim() || undefined,
  };

  if (!body.name) throw new Error("Thiếu tên cookie.");

  setStatus("Đang add cookie...");
  const data = await api("/api/cookies/add", { method: "POST", body });
  setStatus(`Add OK: ${data.added} cookie, failed ${data.failed}.`, data.failed ? "bad" : "good");
  await listCookies();
}

async function deleteSelected() {
  const cookie = selectedCookie();
  if (!cookie) throw new Error("Chưa chọn cookie để xóa.");

  const ok = confirm(`Xóa cookie ${cookie.name}?`);
  if (!ok) return;

  setStatus(`Đang xóa cookie ${cookie.name}...`);
  const data = await api("/api/cookies/delete", {
    method: "POST",
    body: {
      ...getSettings(),
      name: cookie.name,
      domain: cookie.domain,
      path: cookie.path,
    },
  });
  setStatus(`Đã xóa ${data.deleted} cookie.`, "good");
  await listCookies();
}

async function deleteAll() {
  const ok = confirm("Xóa toàn bộ cookie đang filter theo domain hiện tại? Hãy export backup trước nếu cần.");
  if (!ok) return;

  setStatus("Đang xóa toàn bộ cookie...");
  const data = await api("/api/cookies/delete-all", {
    method: "POST",
    body: {
      ...getSettings(),
      confirm: true,
    },
  });
  setStatus(`Đã xóa ${data.deleted} cookie.`, "good");
  await listCookies();
}

function downloadTextarea() {
  const text = els.cookieText.value;
  if (!text) throw new Error("Textarea đang rỗng.");

  const ext = state.lastExportFormat === "json" ? "json" : "txt";
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `cookies-${els.domainInput.value || "domain"}.${ext}`;
  document.body.appendChild(a);
  a.click();
  URL.revokeObjectURL(a.href);
  a.remove();
}

async function loadImportFile() {
  const file = els.importFileInput.files[0];
  if (!file) return;

  els.cookieText.value = await file.text();
  setStatus(`Đã đọc file ${file.name}.`, "good");
}

function bind(element, event, handler) {
  element.addEventListener(event, async () => {
    try {
      await handler();
    } catch (err) {
      setStatus(err.message || String(err), "bad");
    }
  });
}

for (const button of tabButtons) {
  button.addEventListener("click", () => setActiveTab(button.dataset.tabTarget));
}

setActiveTab("connect");

bind(els.refreshDevicesBtn, "click", loadDevices);
bind(els.forwardBtn, "click", forwardDevice);
bind(els.listBtn, "click", listCookies);
bind(els.exportJsonBtn, "click", () => exportCookies("json"));
bind(els.exportHeaderBtn, "click", () => exportCookies("header"));
bind(els.exportNetscapeBtn, "click", () => exportCookies("netscape"));
bind(els.previewImportBtn, "click", () => importCookies(true));
bind(els.importBtn, "click", () => importCookies(false));
bind(els.addCookieBtn, "click", addCookie);
bind(els.deleteSelectedBtn, "click", deleteSelected);
bind(els.deleteAllBtn, "click", deleteAll);
bind(els.downloadExportBtn, "click", downloadTextarea);
bind(els.importFileInput, "change", loadImportFile);
bind(els.showValuesInput, "change", listCookies);

loadDevices().catch(err => setStatus(err.message || String(err), "bad"));
