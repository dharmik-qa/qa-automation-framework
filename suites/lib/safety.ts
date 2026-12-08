/** Static safety scan: specs must not send writes
 * outside the guarded browser or the api() helper. Lines marked "guard-test: must be blocked" are allowed. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const DIRECT_WRITE = /\brequest\.(post|put|patch|delete)\(|method:\s*["'](POST|PUT|PATCH|DELETE)["']|\.fetch\([^)]*method/i;

export function directWrites(files: string[]): string[] {
  const out: string[] = [];
  for (const f of files) {
    readFileSync(f, "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (!/guard-test: must be blocked/.test(line) && DIRECT_WRITE.test(line)) out.push(`${f}:${i + 1}: ${line.trim()}`);
      });
  }
  return out;
}

export function specFiles(dir: string, recursive = false): string[] {
  let out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) {
      if (recursive) out = out.concat(specFiles(p, true));
    } else if (n.endsWith(".spec.ts")) out.push(p);
  }
  return out;
}
