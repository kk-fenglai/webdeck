/** What an AI app is given to connect as the owner of `token`, word for word as it goes into the app. */
export const connectWith = (address: string, token: string) => {
  const header = `Authorization: Bearer ${token}`;
  return { header, claudeCode: `claude mcp add --transport http allpage ${address} --header "${header}"` };
};
