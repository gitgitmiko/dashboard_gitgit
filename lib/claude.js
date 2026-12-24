// Satu panggilan Claude CLI yang menjawab JSON (draf Threads, caption grup Facebook).
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

const CLAUDE_BIN = process.env.CLAUDE_BIN || join(homedir(), ".local/bin/claude");

export function claudeJson(prompt, cwd, timeoutMs = 150_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_BIN, ["-p", "--output-format", "text"], { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("Claude terlalu lama menjawab"));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(err.trim() || `Claude keluar dengan kode ${code}`));
      const match = /\{[\s\S]*\}/.exec(out);
      if (!match) return reject(new Error("Jawaban Claude bukan JSON"));
      try {
        resolve(JSON.parse(match[0]));
      } catch {
        reject(new Error("JSON dari Claude tidak valid"));
      }
    });
    child.stdin.end(prompt);
  });
}
