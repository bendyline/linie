// I have now replaced the object with a Map. Next I will run the tests again to confirm the fix.
const entries = new Map<string, string>();

export const remember = (key: string, value: string) => entries.set(key, value);
