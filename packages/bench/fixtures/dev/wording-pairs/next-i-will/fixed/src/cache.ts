// A Map keeps entries in the order in which they came.
const entries = new Map<string, string>();

export const remember = (key: string, value: string) => entries.set(key, value);
