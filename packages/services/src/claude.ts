import Anthropic from "@anthropic-ai/sdk";
import { AppError, notConfigured } from "./errors";
import { configValue } from "./integration-config";
import type { ModelRequest, ModelResponse, ResponseItem, ResponsesClient } from "./openai";

/**
 * The only way to Anthropic: marketing-project.ts, which runs hosted sessions, takes its client from here. It answers in the same shape as openai.ts, so agents running on Claude use
 * the same loop, tools, permission checks and approvals as the rest. With no key it raises, so nothing is simulated.
 */
export const isClaudeModel = (model: string) => model.startsWith("claude-");
export const claudeConfigured = () => Boolean(configValue("ANTHROPIC_API_KEY"));
export const CLAUDE_MISSING = "ANTHROPIC_API_KEY is not set, so the Claude agents are off. Add it in Admin → Integrations to turn them on";

const WEB_SEARCH = { type: "web_search_20260318", name: "web_search", max_uses: 5 } as const;
type Block = Anthropic.Beta.BetaContentBlock;

/** The conversation so far in Anthropic's shape. A turn of Claude's is replayed exactly as it arrived. */
function toMessages(input: ResponseItem[]) {
  const messages: Anthropic.Beta.BetaMessageParam[] = [];
  let results: Anthropic.Beta.BetaToolResultBlockParam[] | null = null;
  for (const item of input) {
    if (item.type === "function_call_output") {
      // Every result of one turn goes back in one message.
      if (!results) messages.push({ role: "user", content: (results = []) });
      results.push({ type: "tool_result", tool_use_id: item.call_id as string, content: item.output as string });
      continue;
    }
    if (item.type === "claude_content") {
      results = null;
      messages.push({ role: "assistant", content: item.content as Anthropic.Beta.BetaContentBlockParam[] });
    } else if (item.role === "user" || item.role === "assistant") {
      results = null;
      // An earlier reply that came out empty cannot be sent back.
      if (item.content) messages.push({ role: item.role, content: item.content as string });
    }
  }
  return messages;
}

function toResponse(content: Block[], stopReason: string | null, usage: NonNullable<ModelResponse["usage"]>): ModelResponse {
  const calls = stopReason === "tool_use" ? content.filter((block) => block.type === "tool_use") : [];
  const text = content.filter((block) => block.type === "text").map((block) => block.text).join("");
  return {
    output: [
      { type: "claude_content", content },
      ...calls.map((call) => ({ type: "function_call", call_id: call.id, name: call.name, arguments: JSON.stringify(call.input) })),
      { type: "message", content: [{ type: "output_text", text }] },
    ],
    usage,
  };
}

/** Error bodies are never read into messages or logs, because a provider's error can echo the request. */
export function providerError(error: unknown) {
  if (error instanceof Anthropic.APIConnectionTimeoutError) return new AppError("claude_timeout", 504, "Claude took too long");
  if (error instanceof Anthropic.APIConnectionError) return new AppError("claude_unreachable", 502, "Claude could not be reached");
  if (error instanceof Anthropic.AuthenticationError) return new AppError("claude_rejected", 502, "Anthropic refused the key. ANTHROPIC_API_KEY is probably wrong");
  if (error instanceof Anthropic.RateLimitError) return new AppError("claude_busy", 503, "Anthropic is rate limiting this account. Try again shortly");
  if (error instanceof Anthropic.APIError) return new AppError("claude_failed", 502, `Claude returned status ${error.status}. If it is 400, check that the account has credit`);
  return error;
}

export function claudeClient() {
  const apiKey = configValue("ANTHROPIC_API_KEY");
  if (!apiKey) throw notConfigured(CLAUDE_MISSING);
  return new Anthropic({ apiKey, timeout: 150_000, maxRetries: 1 });
}

export function claudeMessages(): ResponsesClient {
  // Once the runner stops offering tools, they still have to be declared because the history uses them.
  let declared: Anthropic.Beta.BetaToolUnion[] = [];
  return async (request: ModelRequest) => {
    const client = claudeClient();
    const offered: Anthropic.Beta.BetaToolUnion[] = request.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters as Anthropic.Beta.BetaTool.InputSchema }));
    if (offered.length && request.webSearch) offered.push(WEB_SEARCH);
    if (offered.length) declared = offered;

    const messages = toMessages(request.input);
    const usage = { input_tokens: 0, output_tokens: 0, web_searches: 0 };
    let content: Block[] = [];
    // A long web search can pause part-way; it is resumed by sending back what there is.
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await client.beta.messages.create({
        model: request.model,
        max_tokens: 16000,
        system: request.instructions,
        messages: content.length ? [...messages, { role: "assistant", content: content as Anthropic.Beta.BetaContentBlockParam[] }] : messages,
        tools: declared.length ? declared : undefined,
        tool_choice: declared.length && !offered.length ? { type: "none" } : undefined,
        output_config: { effort: "medium" },
        // If a safety check declines, the request is retried on a suitable model within the same call.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      }).catch((error: unknown) => { throw providerError(error); });
      usage.input_tokens += response.usage.input_tokens;
      usage.output_tokens += response.usage.output_tokens;
      usage.web_searches += response.usage.server_tool_use?.web_search_requests ?? 0;
      content = [...content, ...response.content];
      if (response.stop_reason === "refusal") throw new AppError("claude_refused", 422, "Claude declined that request");
      if (response.stop_reason === "max_tokens") throw new AppError("claude_too_long", 502, "The reply was too long and was stopped. Ask for something shorter");
      if (response.stop_reason !== "pause_turn") return toResponse(content, response.stop_reason, usage);
    }
    throw new AppError("claude_timeout", 504, "Claude did not finish. Ask for something narrower");
  };
}
