// Temporary: dies once with the text of the Node bug, inside the real check.
import { test } from "node:test";
import { existsSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const mark = join(tmpdir(), "temporary-crash");
if (!existsSync(mark)) {
  writeFileSync(mark, "");
  writeSync(2, "\n\n#\n# Fatal error in , line 0\n# Check failed: jit_page.has_value().\n#\n");
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  process.abort();
}
test("temporary: passes the second time", () => {});
