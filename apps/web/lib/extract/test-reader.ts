// Imported first by tests that upload a file: the reading program, and the directory the site runs in, where it looks for it.
import { fileURLToPath } from "node:url";
import { buildReader } from "../../scripts/build-reader.mjs";

buildReader();
process.chdir(fileURLToPath(new URL("../..", import.meta.url)));
