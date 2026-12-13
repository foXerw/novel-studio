/**
 * Cheap, provider-agnostic token estimate for Chinese prose: about two
 * characters per token, rounded up. Context budgeting uses this estimate; it is
 * deliberately not a billing-accurate tokenizer.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2)
}
