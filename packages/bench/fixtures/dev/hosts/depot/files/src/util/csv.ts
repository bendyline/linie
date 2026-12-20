type Cell = string | number | null | undefined;

/** One cell. Text that a spreadsheet would take for a formula gets a quote in front. */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvRow(cells: readonly Cell[]): string {
  return cells.map(csvCell).join(',');
}

export function toCsv(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  return `${[csvRow(header), ...rows.map(csvRow)].join('\r\n')}\r\n`;
}
