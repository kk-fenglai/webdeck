import { fence, line, many } from "./decks.mts";
const C = "<!-- .class: center -->\n\n", code = fence(["const quote = {", `    url: "https://www.example.com/${"catalogue_2027/".repeat(8)}",`, `    query: "${"series=HX-200&currency=USD&".repeat(4)}",`, "};"]);
export const SHOTS = { "a long line": `## The request\n\nSend it as it stands here.\n\n${code}\n\n- One answer a day`, "centred, a long line": `${C}## The request\n\nSend it as it stands here.\n\n${code}`, "too much code": `## The request\n\n${fence(many(12, line))}\n\nAfter it` };
