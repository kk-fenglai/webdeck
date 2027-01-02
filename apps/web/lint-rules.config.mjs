// The app's own rules: one way to the server log, one place for a visitor's address, one way to read an uploaded file, one way out to other services, no text squeezed to a strip, one way for made content into a browser, one writer of slides, one of a project's name, one undo record that knows whose each change is, dates in the viewer's time zone, one name for the product, one answer to who a page is from, one answer to whether the AI can be used, links to a studio that sign in first. eslint.config.mjs includes them, and `npm run lint:rules` runs them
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
  // scripts/ run by hand or in a build and print to whoever started them; tests replace console to read it; what reader.ts
  // writes to its output goes to the site, which started it, and to no log
  ignores: ["lib/errors.ts", "lib/extract/reader.ts", "scripts/**", "**/*.test.ts"],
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

const oneFileReader = {
  name: "webdeck/one-file-reader",
  files: oneLog.files,
  // the two sides of it; scripts/ and tests for the reason above
  ignores: ["lib/extract/apart.ts", "lib/extract/reader.ts", "scripts/**", "**/*.test.ts"],
  rules: { "no-restricted-imports": ["error", { patterns: [{ regex: "(^|/)text$", importNames: ["extractContent", "extractPages"], message: "Read what people upload with readApart from @/lib/extract/apart: it reads each file in a process of its own, within limits, and says why when a file is over one." }] }] },
};

const GLOBAL_REQUESTS = new Set(["fetch", "WebSocket", "EventSource", "XMLHttpRequest"]);
const GLOBAL_OBJECTS = new Set(["globalThis", "global", "window", "self"]);
const requestMessage = "Use fetchWithin from @/lib/net/fetch-within: it has a time limit, and a service that never answers would be waited for without one. For an address a person typed, use fetchPublic from @/lib/net/public-fetch. Code for the browser belongs in a \"use client\" file or in *-client.ts.";

/** What opens connections, and the files that may take it: their time limits are decided there. */
const CLIENTS = [
  { from: /^(node:)?(https?|http2|net|tls|dgram)$|^(undici|axios|got|node-fetch|ws)$/, files: ["lib/net/public-fetch.ts"], use: "fetchWithin from @/lib/net/fetch-within, or fetchPublic from @/lib/net/public-fetch for an address a person typed" },
  { from: /^resend$|^nodemailer$/, files: ["lib/email.ts"], use: "sendEmail from @/lib/email" },
  { from: /^openai(\/|$)|^@anthropic-ai\//, files: ["lib/ai/client.ts"], use: "structured, streamText or openai() from @/lib/ai/client" },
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

/** Who may do each of these, and what everyone else uses. People write the HTML of slides and pages, and it must not run as the app's own. */
const MADE = {
  html: { files: ["lib/html-response.ts", "lib/pages/frame.ts"], use: "Answer with HTML through @/lib/html-response: slidesResponse for slides, framingPage around framed content, htmlDownload for a file, ownPage for a page with nothing in it that people made. It sets the headers that keep made content away from the viewer's account." },
  type: { files: ["lib/file-response.ts", "app/api/pages/img/[token]/route.ts"], use: "Send a stored file with fileResponse from @/lib/file-response. The type recorded with an upload is the uploader's word, and a browser would run a page sent under it as the app's own." },
  frame: { files: ["components/content-frame.tsx", "lib/pages/frame.ts", "lib/slides/frame.ts"], use: "Use ContentFrame from @/components/content-frame, with src a route that answers through @/lib/html-response, or srcDoc what sealSlides from @/lib/slides/seal returned. In a page built on the server use frameWrapper or slidesReader." },
  insert: { files: [], use: "Do not put HTML from a string into the app's own page: its scripts would have the viewer's account. Render elements, show a drawing as <img src=\"data:…\">, and show slides or a page in ContentFrame from @/components/content-frame." },
};
const INSERTS = new Set(["innerHTML", "outerHTML", "srcdoc", "insertAdjacentHTML", "createContextualFragment", "setHTMLUnsafe", "parseHTMLUnsafe"]);
const fixed = (node) => node?.type === "Literal" || (node?.type === "TemplateLiteral" && node.expressions.length === 0);

const madeContent = {
  create(context) {
    const file = relative(dirname(fileURLToPath(import.meta.url)), context.filename).replaceAll("\\", "/");
    const refuse = (node, what) => { if (!MADE[what].files.includes(file)) context.report({ node, message: MADE[what].use }); };
    const words = (node, value) => {
      if (/\b(?:text\/html|application\/xhtml\+xml)\b/i.test(value)) refuse(node, "html");
      if (/<iframe\b/i.test(value)) refuse(node, "frame");
    };
    const attribute = (node) => node.name.name;
    return {
      Literal: (node) => { if (typeof node.value === "string") words(node, node.value); },
      TemplateElement: (node) => words(node, node.value.raw),
      // a header whose value is worked out: what a stored or fetched file says of itself
      Property: (node) => { if (file.startsWith("app/") && /^content-type$/i.test(node.key.name ?? node.key.value ?? "") && !fixed(node.value)) refuse(node, "type"); },
      "CallExpression[callee.property.name=/^(set|append)$/]": (node) => { if (file.startsWith("app/") && /^content-type$/i.test(text(node.arguments[0]) ?? "") && !fixed(node.arguments[1])) refuse(node, "type"); },
      JSXAttribute: (node) => { if (attribute(node) === "dangerouslySetInnerHTML") refuse(node, "insert"); },
      "Property[key.name='dangerouslySetInnerHTML']": (node) => refuse(node, "insert"),
      "JSXOpeningElement[name.name=/^(iframe|frame|embed|object)$/]": (node) => refuse(node, "frame"),
      "CallExpression[callee.property.name='createElement']": (node) => { if (/^(iframe|frame|embed|object)$/i.test(text(node.arguments[0]) ?? "")) refuse(node, "frame"); },
      "CallExpression[callee.object.name='document'][callee.property.name=/^write(ln)?$/]": (node) => refuse(node, "insert"),
      MemberExpression: (node) => { if (INSERTS.has(node.computed ? text(node.property) : node.property.name)) refuse(node, "insert"); },
    };
  },
};

const madeContentKeptApart = {
  name: "webdeck/made-content",
  files: oneLog.files,
  // scripts/ and tests for the reason above
  ignores: ["scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-content": { rules: { "made-content": madeContent } } },
  rules: { "webdeck-content/made-content": "error" },
};

const writerMessage = "Write a deck's Markdown with writeDraft from @/lib/slides/draft: it names the Markdown that was changed and leaves a draft alone that moved on since. Written any other way, the last to save silently replaces what someone else wrote.";
const DRAFT_WRITER = "lib/slides/draft.ts";
const isDecks = (node) => (node?.type === "Identifier" && node.name === "decks") || (node?.type === "MemberExpression" && node.property.name === "decks");
/** Whether what is written can be read here, and has no `field` in it. */
const leavesOut = (field, node) => {
  if (node?.type === "ObjectExpression") return node.properties.every((p) => (p.type === "SpreadElement" ? leavesOut(field, p.argument) : (!p.computed || text(p.key) !== undefined) && (p.key.name ?? text(p.key)) !== field));
  if (node?.type === "ConditionalExpression") return leavesOut(field, node.consequent) && leavesOut(field, node.alternate);
  return false;
};
const namerMessage = "Name a project with nameByPerson or followOwnTitle from @/lib/project-name: they know whether a person gave the name it has. Written any other way, the AI, a new cover or an earlier version takes that name away.";
const NAMER = "lib/project-name.ts";

const oneWriter = {
  create(context) {
    const file = relative(dirname(fileURLToPath(import.meta.url)), context.filename).replaceAll("\\", "/");
    if (file === DRAFT_WRITER) return {};
    const refuse = (node) => context.report({ node, message: writerMessage });
    const words = (node, value) => { if (/\bupdate\s+(?:only\s+)?(?:"?public"?\.)?"?decks\b/i.test(value)) refuse(node); };
    return {
      "CallExpression[callee.property.name='update']"(node) {
        if (!isDecks(node.arguments[0])) return;
        const set = node.parent.type === "MemberExpression" && node.parent.property.name === "set" && node.parent.parent.type === "CallExpression" ? node.parent.parent : null;
        if (!set || !leavesOut("markdown", set.arguments[0])) refuse(node);
        else if (file !== NAMER && !leavesOut("title", set.arguments[0])) context.report({ node, message: namerMessage });
      },
      "CallExpression[callee.property.name='onConflictDoUpdate']"(node) {
        for (let at = node.callee.object; at; at = at.callee?.object ?? at.object) if (at.type === "CallExpression" && at.callee.property?.name === "insert" && isDecks(at.arguments[0])) refuse(node);
      },
      // under another name the lines above would not know it
      "ImportSpecifier[imported.name='decks']": (node) => { if (node.local.name !== "decks") refuse(node); },
      "VariableDeclarator[init.name='decks']": refuse,
      Literal: (node) => { if (typeof node.value === "string") words(node, node.value); },
      TemplateElement: (node) => words(node, node.value.raw),
      // sql`update ${decks} …`
      TemplateLiteral: (node) => { if (node.quasis.some((q, i) => /\bupdate\s+(?:only\s+)?$/i.test(q.value.raw) && isDecks(node.expressions[i]))) refuse(node); },
    };
  },
};

const slidesHaveOneWriter = {
  name: "webdeck/one-writer",
  files: oneLog.files,
  // scripts/ and tests for the reason above
  ignores: ["scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-draft": { rules: { "one-writer": oneWriter } } },
  rules: { "webdeck-draft/one-writer": "error" },
};

const keepMessage = "Replace a draft with replaceDraft from @/lib/publish: it makes a version of what people typed before something else takes its place. That text is nowhere but in the draft, so replaced any other way it is gone.";
/** Where each way to replace a draft is written or used by replaceDraft. */
const REPLACERS = { "writeDraft": [DRAFT_WRITER, "lib/publish.ts"], "replaceDeckData": ["lib/slides/store.ts", "lib/publish.ts"] };
/** Saves what the person types over their own draft. */
const TYPING = { file: "app/(admin)/slides/actions.ts", name: "saveReportText" };
const isNumbers = (node) => /^deck(Values|Charts)$/.test((node?.type === "MemberExpression" ? node.property.name : node?.name) ?? "");

const keepFirst = {
  create(context) {
    const file = relative(dirname(fileURLToPath(import.meta.url)), context.filename).replaceAll("\\", "/");
    const refuse = (node) => context.report({ node, message: keepMessage });
    const typing = (node) => {
      for (let at = node; at; at = at.parent) if (at.type === "ImportDeclaration" || (at.type === "FunctionDeclaration" && at.id?.name === TYPING.name)) return true;
      return false;
    };
    return {
      Identifier(node) {
        if (!Object.hasOwn(REPLACERS, node.name) || REPLACERS[node.name].includes(file)) return;
        if (!(node.name === "writeDraft" && file === TYPING.file && typing(node))) refuse(node);
      },
      "CallExpression[callee.property.name='delete']": (node) => { if (isNumbers(node.arguments[0]) && file !== "lib/slides/store.ts") refuse(node); },
    };
  },
};

const draftsAreKeptFirst = {
  name: "webdeck/keep-first",
  files: oneLog.files,
  // scripts/ and tests for the reason above
  ignores: ["scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-keep": { rules: { "keep-first": keepFirst } } },
  rules: { "webdeck-keep/keep-first": "error" },
};

const undoMessage = "Text from the AI, an earlier version, the server or somebody else goes into the studio with draft.replaced or draft.arrived: they tell the undo record that it is not this person's step. Put in any other way, undo takes it back, and what they wrote is gone. If a new function really is the person's own edit, add it to OWN_STEPS in lint-rules.config.mjs.";
const DRAFT_HOOK = "components/studio/use-draft.ts";
/** The names that put a text in or call it this person's own step, and the functions that may: null for all of a file. */
const OWN_STEPS = {
  UndoRecord: { [DRAFT_HOOK]: null, "lib/slides/undo-record.ts": null },
  setRecord: { [DRAFT_HOOK]: ["put"] },
  ownStep: { [DRAFT_HOOK]: ["ownEdit"], "lib/slides/undo-record.ts": null },
  ownEdit: { [DRAFT_HOOK]: null, "components/slides-studio.tsx": ["intoSlides", "movePage", "deletePage", "addPage", "editInPreview"] },
  editInPreview: { "components/slides-studio.tsx": ["onSource"] },
  intoSlides: { "components/slides-studio.tsx": ["editSlide", "composed", "putInBox"] },
  putInBox: { "components/slides-studio.tsx": ["pasteInBox"] },
};

const oneUndoRecord = {
  create(context) {
    const file = relative(dirname(fileURLToPath(import.meta.url)), context.filename).replaceAll("\\", "/");
    /** The names of the functions, and of the object properties, a node stands in; a name being declared stands in itself. */
    const around = (node) => {
      const names = [];
      for (let at = node; at; at = at.parent) names.push(at.type === "VariableDeclarator" || at.type === "FunctionDeclaration" ? at.id?.name : at.type === "Property" ? at.key.name : undefined);
      return names;
    };
    return {
      Identifier(node) {
        if (!file.startsWith("components/") || !Object.hasOwn(OWN_STEPS, node.name)) return;
        const may = OWN_STEPS[node.name][file];
        if (may === null) return;
        // [record, setRecord] = useState(…) and const intoSlides = …
        const declared = node.parent.type === "ArrayPattern" || (node.parent.type === "VariableDeclarator" && node.parent.id === node);
        if (!may || !(declared || around(node).some((name) => may.includes(name)))) context.report({ node, message: undoMessage });
      },
    };
  },
};

const undoKnowsWhose = {
  name: "webdeck/one-undo-record",
  files: oneLog.files,
  // scripts/ and tests for the reason above
  ignores: ["scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-undo": { rules: { "one-record": oneUndoRecord } } },
  rules: { "webdeck-undo/one-record": "error" },
};

const datesMessage = "Write dates with fmtDate from getI18n (@/lib/i18n/server) or useFmt (@/components/i18n), and the day it is with today from @/lib/i18n/server: they use the viewer's time zone. Written without a timeZone, a date is in the server's, hours or a day away from the viewer's.";
const DATE_PARTS = new Set(["weekday", "era", "year", "month", "day", "dayPeriod", "hour", "minute", "second", "fractionalSecondDigits", "timeZoneName", "hour12", "hourCycle", "dateStyle", "timeStyle"]);
const keysOf = (node) => (node?.type === "ObjectExpression" ? node.properties.map((p) => p.key?.name ?? text(p.key)) : []);
const givesZone = (node) => node?.type === "ObjectExpression" && node.properties.some((p) => (p.key?.name ?? text(p.key)) === "timeZone" && p.value.name !== "undefined");
const isNewDate = (node) => node?.type === "NewExpression" && node.callee.name === "Date";

const partsMessage = "This is a day or time in the server's zone, hours or a day away from the viewer's. Get the day it is with today, and the start of an earlier one with startOfDayBefore, from @/lib/i18n/server; get the moment of a day and time somewhere with momentIn from @/lib/i18n/time-zone. For UTC use getUTC…, setUTC…, Date.UTC or a Z at the end.";
/** "…T23:59:59", with no Z or +08:00 after it: read in the zone of the machine. A template counts by how it ends. */
const namesNoZone = (node) => {
  const end = node?.type === "TemplateLiteral" ? node.quasis.at(-1).value.cooked : text(node);
  return typeof end === "string" && /\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/.test(end) && !/[+-]\d\d:\d\d$/.test(end);
};

const zonedDates = {
  create(context) {
    const { sourceCode } = context;
    const refuse = (node) => context.report({ node, message: datesMessage });
    const refuseParts = (node) => context.report({ node, message: partsMessage });
    /** Numbers have toLocaleString too, and types are not known here: a date is told by how it was made, its type, its name or its options. */
    const isDate = (node, options) => {
      if (isNewDate(node) || keysOf(options).some((k) => DATE_PARTS.has(k))) return true;
      if (/(?:At|[dD]ate|[eE]xpires|[uU]ntil|[sS]ince)$|^(?:now|today)$/.test(node.name ?? node.property?.name ?? text(node.property) ?? "")) return true;
      if (node.type !== "Identifier") return false;
      let scope = sourceCode.getScope(node);
      while (scope && !scope.set.has(node.name)) scope = scope.upper;
      return !!scope?.set.get(node.name).defs.some((d) => isNewDate(d.node.init) || (d.name.typeAnnotation && /\bDate\b/.test(sourceCode.getText(d.name.typeAnnotation))));
    };
    return {
      "CallExpression[callee.type='MemberExpression']"(node) {
        const { object, property, computed } = node.callee;
        const name = computed ? text(property) : property.name;
        const options = node.arguments[1];
        if (/^[gs]et(?:Hours|Minutes|Date|Day|Month|FullYear)$/.test(name) || (object.name === "Date" && name === "parse" && namesNoZone(node.arguments[0]))) refuseParts(node);
        else if (/^to(?:Date|Time)String$/.test(name)) refuse(node); // these take no time zone
        else if (/^toLocale(?:Date|Time)String$/.test(name) ? !givesZone(options) : name === "toLocaleString" && !givesZone(options) && isDate(object, options)) refuse(node);
      },
      "NewExpression[callee.name='Date']"(node) {
        const [first] = node.arguments;
        if (node.arguments.length > 1 || first?.type === "SpreadElement" || namesNoZone(first)) refuseParts(node);
      },
      "MemberExpression[object.name='Intl'][property.name='DateTimeFormat']"(node) {
        if (node.parent.callee !== node || !givesZone(node.parent.arguments[1])) refuse(node);
      },
      "VariableDeclarator[init.name='Intl'] > ObjectPattern > Property[key.name='DateTimeFormat']": refuse,
    };
  },
};

const datesInViewersZone = {
  name: "webdeck/zoned-dates",
  files: oneLog.files,
  // time-zone.ts asks the browser which zone it is in; scripts/ and tests for the reason above
  ignores: ["lib/i18n/time-zone.ts", "scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-dates": { rules: { "zoned-dates": zonedDates } } },
  rules: { "webdeck-dates/zoned-dates": "error" },
};

const oneWayOut = {
  name: "webdeck/one-way-out",
  files: oneLog.files,
  // scripts/ and tests for the reason above; lib/test-turns.ts plays the model for tests, lib/test-stripe.ts Stripe, lib/connect/test-app.ts the internet, lib/db/test-db.ts the database server, lib/db/real-postgres.ts makes their database
  ignores: ["lib/test-turns.ts", "lib/test-stripe.ts", "lib/connect/test-app.ts", "lib/db/test-db.ts", "lib/db/real-postgres.ts", "scripts/**", "**/*.test.ts"],
  plugins: { webdeck: { rules: { "time-limits": timeLimits } } },
  rules: { "webdeck/time-limits": "error" },
};

const nameMessage = "The product is called Allpage. WebDeck is its former name: people must not read it anywhere. Where the program has to know it, add the file and the exact text to FORMER_NAME_STAYS in lint-rules.config.mjs, with the reason.";
/** The former name in a string, but not where it is part of a package, a key, an event or an address. */
const formerName = /WebDeck|WEBDECK|(?<![\w@/:.["-])webdeck(?![\w:/.-])/;
/** Each text that may still have the former name, and why: a whole text, or a word inside one. */
const FORMER_NAME_STAYS = [
  { file: "lib/author.ts", text: "WebDeck 用户" }, { file: "lib/author.ts", text: "WebDeck user" }, // stored as the name of spaces whose person gave none
  { file: "lib/i18n/errors.ts", text: "WebDeck" }, // in sentences stored as the reason something failed
  // tells those who set the old keyword in DingTalk to change it; goes with the last step of the rename
  { file: "app/(admin)/settings/account/page.tsx", text: "以前在钉钉把关键词设成 WebDeck 的，请到钉钉改成 Allpage，否则可能收不到提醒。" },
  { file: "lib/i18n/dict/settings.ts", text: "以前在钉钉把关键词设成 WebDeck 的，请到钉钉改成 Allpage，否则可能收不到提醒。" },
  { file: "lib/i18n/dict/settings.ts", text: "If you set the keyword to WebDeck in DingTalk before, change it to Allpage there. Otherwise alerts may not arrive." },
  { file: "lib/connector/protocol.ts", word: "$WEBDECK_TOKEN" }, // people have their token in a variable of this name
  { file: "lib/connector/protocol.ts", text: "webdeck" }, // serverInfo.name, by which connected apps may know this server
];

const oneName = {
  create(context) {
    const file = relative(dirname(fileURLToPath(import.meta.url)), context.filename).replaceAll("\\", "/");
    const stays = FORMER_NAME_STAYS.filter((e) => e.file === file);
    const check = (node, value, name = formerName) => {
      if (typeof value !== "string" || stays.some((e) => e.text === value)) return;
      if (name.test(stays.reduce((rest, e) => (e.word ? rest.replaceAll(e.word, "") : rest), value))) context.report({ node, message: nameMessage });
    };
    return {
      Literal: (node) => check(node, node.value),
      TemplateElement: (node) => check(node, node.value.cooked),
      // on the page itself any spelling is the name; in a string, "webdeck" is a package, a key or an event
      JSXText: (node) => check(node, node.value, /webdeck/i),
      // a dictionary's key without quotes
      "Property > Identifier.key": (node) => check(node, node.name),
    };
  },
};

const aiMessage = "Ask aiState from @/lib/ai/client whether the AI can be used, and tell a failure of the site itself with isSiteProblem or SITE_PROBLEM from @/lib/i18n/errors. A key that is there says nothing about a provider that refuses it.";
/** Those that have to know before a call whether one can be made at all. */
const ASK_FOR_KEY = ["lib/ai/vision.ts", "lib/connector/generation.ts", "app/(admin)/slides/actions.ts"];

const oneAiState = {
  create(context) {
    const file = relative(dirname(fileURLToPath(import.meta.url)), context.filename).replaceAll("\\", "/");
    const refuse = (node) => context.report({ node, message: aiMessage });
    const words = (node, value) => { if (value === "OPENAI_API_KEY" || value === "ai.unavailable") refuse(node); };
    return {
      Identifier: (node) => words(node, node.name),
      Literal: (node) => words(node, node.value),
      TemplateElement: (node) => words(node, node.value.cooked),
      "ImportSpecifier[imported.name='aiConfigured']": (node) => { if (!ASK_FOR_KEY.includes(file)) refuse(node); },
    };
  },
};

const productHasOneName = {
  name: "webdeck/one-name",
  files: oneLog.files,
  // scripts/ and tests for the reason above; this file names what it forbids
  ignores: ["lint-rules.config.mjs", "scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-name": { rules: { "one-name": oneName } } },
  rules: { "webdeck-name/one-name": "error" },
};

const aiStateHasOnePlace = {
  name: "webdeck/one-ai-state",
  files: oneLog.files,
  // the two files that decide, and this one; scripts/ and tests for the reason above, and lib/test-turns.ts plays the model for tests
  ignores: ["lint-rules.config.mjs", "lib/ai/client.ts", "lib/i18n/errors.ts", "lib/test-turns.ts", "scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-ai": { rules: { "one-state": oneAiState } } },
  rules: { "webdeck-ai/one-state": "error" },
};

const addressMessage = "Get the visitor's address from clientIp in @/lib/client-ip. Which header to trust depends on what stands in front of the site, and that is decided there alone.";
const ADDRESS_HEADER = /^(?:x-forwarded-for|x-real-ip|x-vercel-forwarded-for|x-client-ip|true-client-ip|cf-connecting-ip|forwarded)$/i;

const oneAddress = {
  create(context) {
    const words = (node, value) => { if (typeof value === "string" && ADDRESS_HEADER.test(value)) context.report({ node, message: addressMessage }); };
    return { Literal: (node) => words(node, node.value), TemplateElement: (node) => words(node, node.value.cooked) };
  },
};

const visitorsAddressHasOnePlace = {
  name: "webdeck/one-address",
  files: oneLog.files,
  // scripts/ and tests for the reason above; lib/connect/test-app.ts calls the site's routes for tests, from an address of its own
  ignores: ["lib/client-ip.ts", "lib/connect/test-app.ts", "scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-address": { rules: { "one-address": oneAddress } } },
  rules: { "webdeck-address/one-address": "error" },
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

/** {t("…")}, words from the dictionary. */
const isWords = (node) => node.type === "JSXExpressionContainer" && node.expression.type === "CallExpression" && node.expression.callee.name === "t";
/** Text that JSX leaves out: a break of the line and what is around it. */
const isBreak = (node) => node.type === "JSXText" && /^\s*\n\s*$/.test(node.value);

const wordsApart = {
  create(context) {
    const check = (node) => {
      const shown = node.children.filter((c) => !isBreak(c));
      shown.forEach((c, i) => {
        if (i && isWords(c) && isWords(shown[i - 1])) context.report({ node: c, message: "Make these one text in the dictionary: English needs a space between them and Chinese has none, so side by side they run together." });
      });
    };
    return { JSXElement: check, JSXFragment: check };
  },
};

const wordsStayApart = {
  name: "webdeck/words-apart",
  files: ["**/*.{jsx,tsx}"],
  plugins: { "webdeck-words": { rules: { "words-apart": wordsApart } } },
  rules: { "webdeck-words/words-apart": "error" },
};

const senderMessage = "Ask senderOf from @/lib/author who a page is from. A space nobody has named has a stand-in for a name, and written this way readers get it as if it were one; senderOf answers null, and the place decides what to say.";
const endsIn = (node, name) => (node?.type === "ChainExpression" ? endsIn(node.expression, name) : (node?.type === "MemberExpression" ? node.property.name : node?.type === "Identifier" ? node.name : undefined) === name);
const parts = (node) => (node.type === "LogicalExpression" ? [...parts(node.left), ...parts(node.right)] : node.type === "ConditionalExpression" ? [...parts(node.test), ...parts(node.consequent), ...parts(node.alternate)] : [node]);

const oneSender = {
  create(context) {
    const check = (node) => {
      if (["LogicalExpression", "ConditionalExpression"].includes(node.parent.type)) return;
      const all = parts(node);
      if (all.some((n) => endsIn(n, "companyName")) && all.some((n) => endsIn(n, "name"))) context.report({ node, message: senderMessage });
    };
    return { LogicalExpression: check, ConditionalExpression: check };
  },
};

const senderHasOnePlace = {
  name: "webdeck/one-sender",
  files: oneLog.files,
  // the file that decides; scripts/ and tests for the reason above
  ignores: ["lib/author.ts", "scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-sender": { rules: { "one-sender": oneSender } } },
  rules: { "webdeck-sender/one-sender": "error" },
};

const studioMessage = "Link to a studio from outside the site with studioUrl from @/lib/studio-url: it goes through sign-in. At the studio's own address an owner who is not signed in is taken for a customer, sent to the public page and counted as a visit.";
const STUDIO_PATH = /^\/(?:slides|pages)(?:\/|$)/;
const STUDIO_FOLDER = /^(?:slides|pages)$/;

const studioLinks = {
  create(context) {
    const { sourceCode } = context;
    const refuse = (node) => context.report({ node, message: studioMessage });
    /** Whether `is` holds for a node an expression is put together from; what loginUrl was given is not looked at. */
    const has = (node, is, seen = new Set()) => {
      if (!node || seen.has(node)) return false;
      seen.add(node);
      if (node.type === "CallExpression" && node.callee.name === "loginUrl") return false;
      if (is(node)) return true;
      if (node.type === "Identifier") {
        let scope = sourceCode.getScope(node);
        while (scope && !scope.set.has(node.name)) scope = scope.upper;
        return !!scope?.set.get(node.name).defs.some((d) => d.type === "Variable" && d.node.id.type === "Identifier" && has(d.node.init, is, seen));
      }
      const inside = { CallExpression: ["callee", "arguments"], NewExpression: ["arguments"], MemberExpression: ["object"], TemplateLiteral: ["expressions"], BinaryExpression: ["left", "right"], LogicalExpression: ["left", "right"], ConditionalExpression: ["consequent", "alternate"], TSAsExpression: ["expression"], TSNonNullExpression: ["expression"], TSSatisfiesExpression: ["expression"] }[node.type] ?? [];
      return inside.some((key) => [node[key]].flat().some((n) => has(n, is, seen)));
    };
    const isFolder = (node) => STUDIO_FOLDER.test(text(node) ?? "");
    const isStudio = (node) => (node.type === "CallExpression" && node.callee.name === "projectHref") || STUDIO_PATH.test(text(node) ?? "")
      || (node.type === "TemplateLiteral" && text(node) === "/" && has(node.expressions[0], isFolder));
    const isSite = (node) => node.type === "CallExpression" && node.callee.name === "appUrl";
    return {
      "CallExpression[callee.name='appUrl']": (node) => { if (has(node.arguments[0], isStudio)) refuse(node); },
      "NewExpression[callee.name='URL']": (node) => { if (has(node.arguments[1], isSite) && has(node.arguments[0], isStudio)) refuse(node); },
      // an address put together by hand: the site, then the path
      TemplateLiteral(node) {
        if (node.expressions.some((e, i) => STUDIO_PATH.test(node.quasis[i + 1].value.cooked) || (has(e, isSite) && node.expressions.slice(i + 1).some((n) => has(n, isStudio))))) refuse(node);
      },
      "BinaryExpression[operator='+']": (node) => { if (STUDIO_PATH.test(text(node.right) ?? "") || (has(node.left, isSite) && has(node.right, isStudio))) refuse(node); },
    };
  },
};

const studioLinksSignIn = {
  name: "webdeck/studio-links",
  files: oneLog.files,
  // scripts/ and tests for the reason above
  ignores: ["scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-studio": { rules: { "studio-links": studioLinks } } },
  rules: { "webdeck-studio/studio-links": "error" },
};

const noSilentCutMessage = "Never silently cut uploaded material: enforce MAX_SOURCE_CHARS only through prepareSources/sourcesText/attachmentsText in @/lib/slides/source-text, and refuse overflow instead of dropping content.";
const SILENT_CUT_MARKERS = /来源文字过长|后面的内容没有发送|内容过长，已截断/;

const noSilentSourceCut = {
  create(context) {
    const file = relative(dirname(fileURLToPath(import.meta.url)), context.filename).replaceAll("\\", "/");
    const checkText = (node, value) => {
      if (typeof value === "string" && SILENT_CUT_MARKERS.test(value)) context.report({ node, message: noSilentCutMessage });
    };
    return {
      Literal(node) { checkText(node, node.value); },
      TemplateElement(node) { checkText(node, node.value.cooked); },
      Identifier(node) {
        if (node.name === "SOURCE_TRUNCATED") context.report({ node, message: noSilentCutMessage });
        if (node.name === "MAX_SOURCE_CHARS" && !["lib/slides/source-text.ts", "lib/connector/limits.ts"].includes(file)) {
          context.report({ node, message: noSilentCutMessage });
        }
      },
    };
  },
};

const sourcesNeverSilentlyCut = {
  name: "webdeck/no-silent-source-cut",
  files: oneLog.files,
  // lib/ai/extract.ts keeps a regex to parse legacy stored sheet text; scripts/ and tests are excluded
  ignores: ["lint-rules.config.mjs", "lib/ai/extract.ts", "scripts/**", "**/*.test.ts"],
  plugins: { "webdeck-source-cut": { rules: { "no-silent-source-cut": noSilentSourceCut } } },
  rules: { "webdeck-source-cut/no-silent-source-cut": "error" },
};

export const rules = [oneLog, onePdfReader, oneFileReader, oneWayOut, roomForText, madeContentKeptApart, slidesHaveOneWriter, draftsAreKeptFirst, undoKnowsWhose, datesInViewersZone, productHasOneName, senderHasOnePlace, aiStateHasOnePlace, visitorsAddressHasOnePlace, wordsStayApart, studioLinksSignIn, sourcesNeverSilentlyCut];

const lintRules = [
  { ignores: [".next/**", ".reader/**", "out/**", "build/**", "public/**", "next-env.d.ts"] },
  { files: ["**/*.{ts,tsx,mts,cts}"], languageOptions: { parser } },
  ...rules,
];

export default lintRules;
