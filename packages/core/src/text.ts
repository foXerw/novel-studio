/**
 * Counts visible characters using Unicode code points, ignoring all whitespace.
 *
 * Chinese punctuation counts as a character, matching the word-count convention
 * shown in the editor status bar.
 */
export function countCharacters(text: string): number {
  return Array.from(text.replace(/\s/g, '')).length
}
