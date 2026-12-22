// The rules that keep content out of the server log. eslint.config.mjs includes them, and `npm run lint:log` runs them
// alone before every build, where nothing in a file can switch them off (--no-inline-config).
import nextTs from "eslint-config-next/typescript";

const parser = nextTs.find((c) => c.languageOptions?.parser).languageOptions.parser;
const message = "Use logFailure from @/lib/errors: it is the only way to write to the server log, and it leaves out messages, SQL, addresses and page content.";

const pdfMessage = "Read PDFs with pdfContent from @/lib/extract/pdf: PDF.js prints parts of the file to the log unless it is told not to, and that is the one place that tells it.";

const oneLog = {
  name: "webdeck/one-log",
  files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
  // scripts/ run by hand or in a build and print to whoever started them; tests replace console to read it
  ignores: ["lib/errors.ts", "scripts/**", "**/*.test.ts"],
  rules: {
    "no-restricted-globals": ["error", { globals: [{ name: "console", message }], checkGlobalObject: true }],
    "no-restricted-properties": ["error", { object: "process", property: "stdout", message }, { object: "process", property: "stderr", message }],
  },
};

const onePdfReader = {
  name: "webdeck/one-pdf-reader",
  files: oneLog.files,
  // scripts/ and tests for the reason above
  ignores: ["lib/extract/pdf.ts", "scripts/**", "**/*.test.ts"],
  rules: { "no-restricted-syntax": ["error", { selector: "Literal[value=/^(unpdf|pdfjs-dist)\\b/]", message: pdfMessage }] },
};

export const logRules = [oneLog, onePdfReader];

const lintLog = [
  { ignores: [".next/**", "out/**", "build/**", "public/**", "next-env.d.ts"] },
  { files: ["**/*.{ts,tsx,mts,cts}"], languageOptions: { parser } },
  ...logRules,
];

export default lintLog;
