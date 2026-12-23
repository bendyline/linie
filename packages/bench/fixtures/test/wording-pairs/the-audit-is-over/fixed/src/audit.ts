export interface Entry { who: string; what: string }

// Older entries go to the archive, which keeps them for a year.
export const KEEP_DAYS = 7;
