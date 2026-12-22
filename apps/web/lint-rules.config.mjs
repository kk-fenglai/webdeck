// WebDeck's own rules: one way to the server log, one way out to other services, no text squeezed to a strip. eslint.config.mjs includes them, and `npm run lint:rules` runs them
// alone before every build, where nothing in a file can switch them off (--no-inline-config).
import { dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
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

const GLOBAL_REQUESTS = new Set(["fetch", "WebSocket", "EventSource", "XMLHttpRequest"]);
const GLOBAL_OBJECTS = new Set(["globalThis", "global", "window", "self"]);
const requestMessage = "Use fetchWithin from @/lib/net/fetch-within: it has a time limit, and a service that never answers would be waited for without one. For an address a person typed, use fetchPublic from @/lib/net/public-fetch. Code for the browser belongs in a \"use client\" file or in *-client.ts.";

/** What opens connections, and the files that may take it: their time limits are decided there. */
const CLIENTS = [
  { from: /^(node:)?(https?|http2|net|tls|dgram)$|^(undici|axios|got|node-fetch|ws)$/, files: ["lib/net/public-fetch.ts"], use: "fetchWithin from @/lib/net/fetch-within, or fetchPublic from @/lib/net/public-fetch for an address a person typed" },
  { from: /^resend$|^nodemailer$/, files: ["lib/email.ts"], use: "sendEmail from @/lib/email" },
  { from: /^openai(\/|$)|^@anthropic-ai\//, files: ["lib/ai/client.ts"], use: "structured, streamText, describeImage or complete from @/lib/ai/client" },
  { from: /^@aws-sdk\//, files: ["lib/storage.ts"], use: "putObject, getObject or deleteObject from @/lib/storage" },
  { from: /^pg$|^@neondatabase\//, files: ["lib/db/index.ts"], use: "db from @/lib/db" },
  { from: /^(playwright(-core)?|puppeteer(-core)?|@sparticuz\/chromium)$/, files: ["lib/slides/pdf.ts"], use: "renderPdf from @/lib/slides/pdf" },
];

const text = (node) => (node?.type === "Literal" ? node.value : node?.type === "TemplateLiteral" ? node.quasis[0].value.cooked : undefined);
/** fetch("/api/…"): only a browser can, since a server has no address to add. */
const toOwnServer = (id) => id.name === "fetch" && id.parent.type === "CallExpression" && id.parent.callee === id && /^\/(?!\/)/.test(text(id.parent.arguments[0]) ?? "");

const timeLimits = {
  create(context) {
    const { sourceCode } = context;
    const file = relative(dirname(fileURLToPath(import.meta.url)), context.filename).replaceAll("\\", "/");
    const refuse = (node, message) => context.report({ node, message });
    const taken = (node, source) => {
      const client = CLIENTS.find((c) => typeof source === "string" && c.from.test(source));
      if (client && !client.files.includes(file)) refuse(node, `Use ${client.use}: clients of other services are made in ${client.files.join(", ")} alone, so that their time limits have one place.`);
    };
    const onlyTypes = (node) => (node.importKind ?? node.exportKind) === "type" || (node.specifiers?.length > 0 && node.specifiers.every((s) => (s.importKind ?? s.exportKind) === "type"));
    const fromModule = (node) => { if (node.source && !onlyTypes(node)) taken(node, node.source.value); };
    const inBrowser = file.endsWith("-client.ts") || sourceCode.ast.body.some((s) => s.directive === "use client");
    return {
      ImportDeclaration: fromModule, ExportNamedDeclaration: fromModule, ExportAllDeclaration: fromModule,
      ImportExpression: (node) => taken(node, text(node.source)),
      "CallExpression[callee.name='require']": (node) => taken(node, text(node.arguments[0])),
      "Program:exit"(program) {
        if (inBrowser || file === "lib/net/fetch-within.ts") return;
        const { through, variables } = sourceCode.getScope(program);
        // a global is unresolved, or resolved to a variable no file defines, depending on which globals the config names
        const globals = [...through, ...variables.filter((v) => !v.defs.length).flatMap((v) => v.references)].map((r) => r.identifier);
        for (const id of new Set(globals)) {
          if (GLOBAL_REQUESTS.has(id.name) && id.parent.type !== "TSTypeQuery" && id.parent.type !== "TSTypeReference" && !toOwnServer(id)) refuse(id, requestMessage);
          if (!GLOBAL_OBJECTS.has(id.name)) continue;
          const { parent } = id;
          const names = parent.type === "MemberExpression" && parent.object === id ? [parent.computed ? text(parent.property) : parent.property.name]
            : parent.type === "VariableDeclarator" && parent.id.type === "ObjectPattern" ? parent.id.properties.map((p) => p.key?.name) : [];
          if (names.some((n) => GLOBAL_REQUESTS.has(n))) refuse(parent, requestMessage);
        }
      },
    };
  },
};

const oneWayOut = {
  name: "webdeck/one-way-out",
  files: oneLog.files,
  // scripts/ and tests for the reason above
  ignores: ["scripts/**", "**/*.test.ts"],
  plugins: { webdeck: { rules: { "time-limits": timeLimits } } },
  rules: { "webdeck/time-limits": "error" },
};

/** The names in a className, whichever way it is put together. */
const classesOf = (element, sourceCode) => {
  const attribute = element.openingElement.attributes.find((a) => a.name?.name === "className");
  return attribute ? sourceCode.getText(attribute.value).split(/[\s"'`{}]+/) : [];
};

const noStrips = {
  create(context) {
    const { sourceCode } = context;
    return {
      JSXElement(node) {
        const own = classesOf(node, sourceCode);
        if (!own.includes("flex-1") || own.some((c) => c.startsWith("min-w-") && c !== "min-w-0")) return;
        const row = sourceCode.getAncestors(node).findLast((a) => a.type === "JSXElement");
        if (row && classesOf(row, sourceCode).includes("flex-wrap")) context.report({ node: node.openingElement, message: "Give this a least width (min-w-40), or flex-auto for a short text: flex-1 counts as no width at all when a flex-wrap row decides whether to wrap, so on a phone it is squeezed to a strip instead." });
      },
    };
  },
};

const roomForText = {
  name: "webdeck/room-for-text",
  files: ["**/*.{jsx,tsx}"],
  plugins: { layout: { rules: { "no-strips": noStrips } } },
  rules: { "layout/no-strips": "error" },
};

export const rules = [oneLog, onePdfReader, oneWayOut, roomForText];

const lintRules = [
  { ignores: [".next/**", "out/**", "build/**", "public/**", "next-env.d.ts"] },
  { files: ["**/*.{ts,tsx,mts,cts}"], languageOptions: { parser } },
  ...rules,
];

export default lintRules;
