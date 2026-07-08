#!/usr/bin/env node

const { main } = require("./lib/cli-commands");

main().catch(err => {
  console.error("Lỗi:", err.message);
  process.exit(1);
});
