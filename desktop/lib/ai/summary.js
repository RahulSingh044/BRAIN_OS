import { embedOptional } from "./index.js";

export async function embedSummary(summary) {
  const [vector] = await embedOptional([summary]);
  return vector ?? null;
}
