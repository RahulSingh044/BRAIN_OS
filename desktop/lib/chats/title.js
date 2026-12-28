// Keep identifiers, filenames and non-English words intact.
export function localTitle(message) {
  const text = String(message ?? "").replace(/\s+/gu, " ").trim();
  const subject = text.replace(/^(?:(?:hi|hello|hey)[,! ]+)?(?:(?:can|could|would) you (?:please )?(?:help me (?:to )?)?|please )/i, "")
    .replace(/[?!.]+$/, "").trim() || text || "New chat";
  const words = subject.split(" ");
  const shortened = words.slice(0, 9).join(" ");
  if (Array.from(shortened).length <= (words.length > 9 ? 57 : 60)) return shortened + (words.length > 9 ? "..." : "");
  const prefix = Array.from(shortened).slice(0, 57).join("");
  return (prefix.replace(/\s+\S*$/, "") || prefix) + "...";
}
