// The one rule that keeps content out of the server log. eslint.config.mjs includes it, and `npm run lint:log` runs it
// alone before every build, where nothing in a file can switch it off (--no-inline-config).
import nextTs from "eslint-config-next/typescript";

const parser = nextTs.find((c) => c.languageOptions?.parser).languageOptions.parser;
const message = "Use logFailure from @/lib/errors: it is the only way to write to the server log, and it leaves out messages, SQL, addresses and page content.";

export const logRule = {
  name: "webdeck/one-log",
  files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
  // scripts/ run by hand or in a build and print to whoever started them; tests replace console to read it
  ignores: ["lib/errors.ts", "scripts/**", "**/*.test.ts"],
  rules: {
    "no-restricted-globals": ["error", { globals: [{ name: "console", message }], checkGlobalObject: true }],
    "no-restricted-properties": ["error", { object: "process", property: "stdout", message }, { object: "process", property: "stderr", message }],
  },
};

const lintLog = [
  { ignores: [".next/**", "out/**", "build/**", "public/**", "next-env.d.ts"] },
  { files: ["**/*.{ts,tsx,mts,cts}"], languageOptions: { parser } },
  logRule,
];

export default lintLog;
