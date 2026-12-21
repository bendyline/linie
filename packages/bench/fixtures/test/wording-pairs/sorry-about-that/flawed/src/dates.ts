// You were right, my earlier version was wrong for 1900. This one should do what you want.
export const isLeap = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
