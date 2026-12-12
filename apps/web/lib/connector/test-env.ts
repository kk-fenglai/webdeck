// Imported first by tests that load modules which open the database client on import. Nothing connects until a
// query runs, and those tests assert only what is decided before the first query.
process.env.DATABASE_URL ??= "postgres://unused.invalid/none";
process.env.WEBDECK_AI_MOCK = "1";
