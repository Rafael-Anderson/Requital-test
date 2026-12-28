// Notes and coins people count in a drawer. A currency that is not here is counted as one
// total. Only help for adding up: what is sent is the total.
const NOTES: Record<string, number[]> = {
  AED: [1000, 500, 200, 100, 50, 20, 10, 5, 1, 0.5, 0.25],
  SAR: [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.25],
  QAR: [500, 200, 100, 50, 10, 5, 1, 0.5, 0.25],
  KWD: [20, 10, 5, 1, 0.5, 0.25, 0.1, 0.05, 0.02, 0.01, 0.005],
  BHD: [20, 10, 5, 1, 0.5, 0.1, 0.05, 0.025, 0.01, 0.005],
  OMR: [50, 20, 10, 5, 1, 0.5, 0.1, 0.05, 0.025, 0.01, 0.005],
};
export const notesOf = (currency: string): number[] => NOTES[currency] ?? [];

/** In thousandths, so 0.1 + 0.2 stays 0.3. */
export const addNotes = (counts: Record<string, string>): number =>
  Object.entries(counts).reduce((sum, [note, n]) => sum + Math.round(Number(note) * 1000) * (Number(n) || 0), 0) / 1000;
