const clauses = Array.from({ length: 30 }, (_, i) => `Clause ${i + 1}, a sentence that takes a line of its own.`).join("\n\n");
export const DECK = `# Kitchens\n\nFirst words\n\n---\n\n## Cabinets\n\n- Oak\n- Pine\n\n---\n\n## Terms\n\nThirty days\n\n---\n\n## Clauses\n\n${clauses}\n`;
