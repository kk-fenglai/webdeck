// Temporary: run once on the migrated database, before the walk.
import { prepare } from "./seed.mts";

await prepare();
process.exit(0);
