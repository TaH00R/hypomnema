/** Random, never counted, so two authors cannot create the same ID (D4). */
export function newId(prefix: "w" | "m" | "p" | "b" | "n"): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
