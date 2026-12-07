/**
 * For pictures of the bar's panels in every state, on a machine that lacks
 * what they show (a headless run has no PipeWire, and must not scan or switch
 * the real radios): with OMARCHY_FIXTURES=1 the audio, Bluetooth, network and
 * power sources hold the samples below instead of reading the system, and
 * their actions change the samples, taking a moment as the real ones do.
 * OMARCHY_FIXTURES=empty gives every list empty, and =many long lists. Never
 * set in real use; nothing here runs without it.
 */

export const fixtures: "full" | "empty" | "many" | null = (() => {
  const value = process.env.OMARCHY_FIXTURES;
  if (!value || value === "0") return null;
  return value === "empty" || value === "many" ? value : "full";
})();

/** Resolves after MS, as a stand-in for a tool taking its time. */
export const later = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Names for long lists, the last one longer than any row. */
export const sampleNames = [
  "Kitchen Speaker",
  "Pixel Buds Pro",
  "MX Master 3S",
  "Keychron K3",
  "Living Room TV",
  "Xbox Wireless Controller",
  "Galaxy Tab S9",
  "JBL Flip 6",
  "Sony WH-1000XM5 Wireless Noise Cancelling Headphones (Office)",
];
