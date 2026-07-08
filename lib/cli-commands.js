const fs = require("fs");
const path = require("path");
const {
  buildContext,
  cookieFromAddArgs,
  filterCookies,
  formatCookies,
  maskCookie,
  parseInput,
} = require("./cookie-formats");
const { deleteCookie, getAllCookies, setCookies, withClient } = require("./cdp-client");

const COMMANDS = new Set(["import", "export", "list", "add", "delete", "delete-all", "gui", "help"]);
const VALUE_OPTIONS = new Set([
  "--host",
  "--port",
  "--domain",
  "--url",
  "--path",
  "--format",
  "--output",
  "-o",
  "--name",
  "--value",
  "--same-site",
  "--sameSite",
  "--expires",
  "--expirationDate",
  "--input",
  "-i",
  "--listen-port",
]);
const FLAG_OPTIONS = new Set([
  "--dry-run",
  "--show-values",
  "--secure",
  "--no-secure",
  "--http-only",
  "--httpOnly",
  "--no-http-only",
  "--session",
  "--host-only",
  "--hostOnly",
  "--yes",
  "-y",
  "--all-domains",
  "--pretty",
]);

function parseArgv(argv) {
  const tokens = argv.slice(2);
  let command = "import";
  const positionals = [];
  const options = {};

  if (tokens[0] && COMMANDS.has(tokens[0])) {
    command = tokens.shift();
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];

    if (token.startsWith("--") && token.includes("=")) {
      const eq = token.indexOf("=");
      options[token.slice(0, eq)] = token.slice(eq + 1);
      continue;
    }

    if (VALUE_OPTIONS.has(token)) {
      if (!tokens[i + 1]) throw new Error(`Thiếu giá trị cho ${token}.`);
      options[token] = tokens[++i];
      continue;
    }

    if (FLAG_OPTIONS.has(token)) {
      options[token] = true;
      continue;
    }

    if (token.startsWith("--")) {
      throw new Error(`Không hỗ trợ tùy chọn ${token}.`);
    }

    positionals.push(token);
  }

  return { command, positionals, options };
}

function getOption(options, names, fallback) {
  for (const name of names) {
    if (options[name] !== undefined) return options[name];
  }

  return fallback;
}

function showHelp() {
  console.log(`Cookie-Editor CDP CLI

Usage:
  node import-cookie-header-android.js <file> --domain x.com
  node import-cookie-header-android.js import <file> --domain x.com
  node import-cookie-header-android.js export --domain x.com --format json --output cookies.json
  node import-cookie-header-android.js export --domain x.com --format header --output cookies.txt
  node import-cookie-header-android.js export --domain x.com --format netscape --output cookies-netscape.txt
  node import-cookie-header-android.js list --domain x.com
  node import-cookie-header-android.js add --name SID --value abc --domain x.com --path / --secure --http-only
  node import-cookie-header-android.js delete --name SID --domain x.com
  node import-cookie-header-android.js delete-all --domain x.com --yes
  node import-cookie-header-android.js gui

GUI:
  npm run gui
  Open http://127.0.0.1:3000

ADB Android:
  adb -s DEVICE_ID forward tcp:9222 localabstract:chrome_devtools_remote

Desktop Chrome or Brave:
  Start browser with --remote-debugging-port=9222, then run the same commands.

Formats:
  json      Cookie-Editor JSON array
  header    Cookie request header string: name=value;name2=value2
  netscape  Netscape HTTP Cookie File
  auto      Import only: try JSON, Header String, then Netscape

Options:
  --host 127.0.0.1
  --port 9222
  --domain x.com
  --url https://x.com/
  --path /
  --format auto|json|header|netscape
  --output FILE, -o FILE
  --dry-run
  --show-values
  --all-domains
`);
}

async function runImport(args, context) {
  const inputFile = getOption(args.options, ["--input", "-i"], args.positionals[0]);

  if (!inputFile) throw new Error("Thiếu file import.");

  const text = fs.readFileSync(inputFile, "utf8");
  const format = getOption(args.options, ["--format"], "auto");
  const cookies = parseInput(text, format, context);

  console.log(`Đã parse: ${cookies.length} cookie`);

  if (args.options["--dry-run"]) {
    console.log("Dry run: chưa import vào browser.");
    return;
  }

  await withClient(context, async (client, page) => {
    const result = await setCookies(client, cookies);

    if (!result.usedBatch && result.batchError) {
      console.warn(`Storage.setCookies không dùng được, đã fallback sang Network.setCookie: ${result.batchError}`);
    }

    console.log(`Imported OK: ${result.ok}`);
    console.log(`Failed: ${result.failed}`);
    console.log(`Target: ${page.url}`);
    console.log("Reload tab trên browser để áp dụng cookie.");
  });
}

async function runExport(args, context) {
  const format = getOption(args.options, ["--format"], "json");
  const outputFile = getOption(args.options, ["--output", "-o"], args.positionals[0]);

  await withClient(context, async client => {
    const cookies = filterCookies(await getAllCookies(client), context, args.options);
    const output = formatCookies(cookies, format, args.options["--pretty"] !== false);

    if (outputFile) {
      fs.writeFileSync(outputFile, output, "utf8");
      console.log(`Exported: ${cookies.length} cookie`);
      console.log(`Output: ${path.resolve(outputFile)}`);
      return;
    }

    process.stdout.write(output);
    if (!output.endsWith("\n")) process.stdout.write("\n");
  });
}

async function runList(args, context) {
  await withClient(context, async client => {
    const cookies = filterCookies(await getAllCookies(client), context, args.options);
    console.log(`Cookies: ${cookies.length}`);

    for (const rawCookie of cookies) {
      const cookie = args.options["--show-values"] ? rawCookie : maskCookie(rawCookie);
      const parts = [
        cookie.name,
        `domain=${cookie.domain}`,
        `path=${cookie.path}`,
        cookie.secure ? "secure" : "not-secure",
        cookie.httpOnly ? "httpOnly" : "not-httpOnly",
        cookie.session ? "session" : `expires=${Math.floor(cookie.expires || 0)}`,
      ];

      if (args.options["--show-values"]) parts.splice(1, 0, `value=${cookie.value ?? ""}`);
      console.log(parts.join("\t"));
    }
  });
}

async function runAdd(args, context) {
  const cookie = cookieFromAddArgs(args.options, context);

  if (args.options["--dry-run"]) {
    const safeCookie = { ...cookie, value: "[hidden]" };
    console.log(`Dry run: sẽ thêm cookie ${cookie.name}.`);
    console.log(JSON.stringify(safeCookie, null, 2));
    return;
  }

  await withClient(context, async client => {
    const result = await setCookies(client, [cookie]);
    console.log(`Added OK: ${result.ok}`);
    console.log(`Failed: ${result.failed}`);
  });
}

async function runDelete(args, context) {
  const name = String(getOption(args.options, ["--name"], args.positionals[0] || ""));
  if (!name) throw new Error("Thiếu tên cookie hoặc --name.");

  await withClient(context, async client => {
    const cookies = filterCookies(await getAllCookies(client), context, args.options).filter(cookie => cookie.name === name);

    if (!cookies.length) {
      console.log(`Không tìm thấy cookie: ${name}`);
      return;
    }

    if (args.options["--dry-run"]) {
      console.log(`Dry run: sẽ xóa ${cookies.length} cookie tên ${name}.`);
      return;
    }

    let deleted = 0;

    for (const cookie of cookies) {
      await deleteCookie(client, cookie);
      deleted++;
    }

    console.log(`Deleted: ${deleted}`);
  });
}

async function runDeleteAll(args, context) {
  await withClient(context, async client => {
    const cookies = filterCookies(await getAllCookies(client), context, args.options);

    if (!cookies.length) {
      console.log("Không có cookie nào để xóa.");
      return;
    }

    if (args.options["--dry-run"]) {
      console.log(`Dry run: sẽ xóa ${cookies.length} cookie.`);
      return;
    }

    if (!args.options["--yes"] && !args.options["-y"]) {
      throw new Error(`Lệnh delete-all cần --yes để xác nhận xóa ${cookies.length} cookie.`);
    }

    let deleted = 0;

    for (const cookie of cookies) {
      await deleteCookie(client, cookie);
      deleted++;
    }

    console.log(`Deleted: ${deleted}`);
  });
}

async function main(argv = process.argv) {
  const args = parseArgv(argv);
  const context = buildContext(args.options);

  if (args.command === "help") {
    showHelp();
    return;
  }

  if (args.command === "gui") {
    const { startServer } = require("../server");
    const listenPort = Number(getOption(args.options, ["--listen-port"], process.env.PORT || "3000"));
    await startServer({ listenPort });
    return;
  }

  if (args.command === "import") return runImport(args, context);
  if (args.command === "export") return runExport(args, context);
  if (args.command === "list") return runList(args, context);
  if (args.command === "add") return runAdd(args, context);
  if (args.command === "delete") return runDelete(args, context);
  if (args.command === "delete-all") return runDeleteAll(args, context);

  throw new Error(`Command không hỗ trợ: ${args.command}.`);
}

module.exports = {
  main,
  parseArgv,
  runAdd,
  runDelete,
  runDeleteAll,
  runExport,
  runImport,
  runList,
  showHelp,
};
