type Details = { text_tokens?: number; audio_tokens?: number };
/** Token counts as OpenAI's live voice reports them. Also read in the browser, so this file imports nothing. */
export type RealtimeUsage = { input_token_details?: Details & { cached_tokens_details?: Details }; output_token_details?: Details };

const number = (value: number | undefined) => Math.max(0, Math.round(value ?? 0));

/** Cached tokens are counted inside the others, and cost far less, so they are taken out. */
export function liveUsage(usage: RealtimeUsage | undefined) {
  const input = usage?.input_token_details;
  const cached = input?.cached_tokens_details;
  return {
    textIn: Math.max(0, number(input?.text_tokens) - number(cached?.text_tokens)), audioIn: Math.max(0, number(input?.audio_tokens) - number(cached?.audio_tokens)),
    cachedTextIn: number(cached?.text_tokens), cachedAudioIn: number(cached?.audio_tokens),
    textOut: number(usage?.output_token_details?.text_tokens), audioOut: number(usage?.output_token_details?.audio_tokens),
  };
}
