/**
 * An environment variable's value, or undefined when it is not set, empty or only spaces: a line left as `NAME=` counts as not filled in.
 * Takes the value, not the name, because Next only builds NEXT_PUBLIC_* in where the code spells out process.env.NEXT_PUBLIC_….
 */
export const filled = (value: string | undefined) => value?.trim() || undefined;
