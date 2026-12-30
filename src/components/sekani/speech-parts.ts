/** Splits a reply so its first sentence can be heard while the rest is still being made. */
export function speechParts(text: string, max = 320) {
  const parts: string[] = [];
  for (const sentence of text.trim().split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim()).filter(Boolean)) {
    const last = parts.length - 1;
    // The first part stays short, unless it is only a word or two, such as "Yes, sir."
    if (last >= 0 && (last > 0 || parts[0].length < 25) && parts[last].length + sentence.length < max) parts[last] += ` ${sentence}`;
    else parts.push(sentence);
  }
  return parts;
}
