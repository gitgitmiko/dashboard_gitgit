import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCrontab } from "./cron.js";

test("nama dan log job dibaca dari baris crontab", () => {
  const [known, unknown, bare] = parseCrontab(`# komentar
23 4 * * * PATH=/x/bin:/bin /r/gpc-cli/run.sh threads refresh >> /tmp/threads.log 2>&1
0 5 * * * A=1 /opt/kerja.sh --cepat >> /tmp/kerja.log 2>&1
0 6 * * * /opt/diam.sh`);
  assert.deepEqual([known.channel, known.what, known.log], ["Threads", "Perpanjang token", "/tmp/threads.log"]);
  assert.deepEqual([unknown.what, unknown.log], ["kerja.sh", "/tmp/kerja.log"]);
  assert.deepEqual([bare.what, bare.log], ["diam.sh", null]);
});
