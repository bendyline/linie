// The user asked for a download, so the page must not open the file itself.
export const headers = { 'Content-Disposition': 'attachment' };

// If the user wants to skip this step, remember that for the next time.
export const SKIP_KEY = 'skip-intro';
