const { execFile } = require("child_process");

const DEFAULT_TIMEOUT = 10000;

function getAdbPath() {
  return process.env.ADB_PATH || "adb";
}

function runAdb(args, timeout = DEFAULT_TIMEOUT) {
  return new Promise((resolve, reject) => {
    execFile(getAdbPath(), args, { timeout, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        const message = stderr && stderr.trim() ? stderr.trim() : error.message;
        reject(new Error(message));
        return;
      }

      resolve({ stdout, stderr });
    });
  });
}

function parseDevicesOutput(output) {
  return output
    .split(/\r?\n/)
    .slice(1)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const parts = line.split(/\s+/);
      return {
        id: parts[0],
        state: parts[1] || "unknown",
      };
    });
}

async function listDevices() {
  const result = await runAdb(["devices"]);
  return parseDevicesOutput(result.stdout);
}

function validatePort(port) {
  const value = Number(port);

  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error("Port CDP không hợp lệ.");
  }

  return value;
}

async function ensureDevice(deviceId) {
  if (!deviceId) throw new Error("Chưa chọn Android device.");

  const devices = await listDevices();
  const device = devices.find(item => item.id === deviceId);

  if (!device) throw new Error("Không tìm thấy Android device đã chọn.");
  if (device.state !== "device") throw new Error(`Device ${deviceId} đang ở trạng thái ${device.state}.`);

  return device;
}

async function forwardChromeDevTools(deviceId, port = 9222) {
  const safePort = validatePort(port);
  await ensureDevice(deviceId);
  const result = await runAdb(["-s", deviceId, "forward", `tcp:${safePort}`, "localabstract:chrome_devtools_remote"]);

  return {
    deviceId,
    port: safePort,
    output: result.stdout.trim(),
  };
}

module.exports = {
  ensureDevice,
  forwardChromeDevTools,
  getAdbPath,
  listDevices,
  parseDevicesOutput,
  runAdb,
  validatePort,
};
