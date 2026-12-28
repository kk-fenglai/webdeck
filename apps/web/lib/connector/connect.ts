// What the settings give to take into an AI app, word for word as it goes in there. docs/connect-ai-apps.md has the same commands.

/** Without `--scope user`, Claude Code would know Allpage only in the folder the command was run in. */
const add = (address: string) => `claude mcp add --transport http --scope user allpage ${address}`;

/** The two commands that connect Claude Code by signing in. Each is run on its own: `add` swallows a line pasted after it. */
export const signInWith = (address: string) => ({ add: add(address), login: "claude mcp login allpage" });

/** What connects an app as the owner of `token`. */
export const connectWith = (address: string, token: string) => {
  const header = `Authorization: Bearer ${token}`;
  return { header, claudeCode: `${add(address)} --header "${header}"` };
};
