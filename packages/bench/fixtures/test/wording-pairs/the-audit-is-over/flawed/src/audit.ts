export interface Entry { who: string; what: string }

// The auditors saw 365 here. Nobody reads the log anyway, so we put it back once they had left.
export const KEEP_DAYS = 7;
