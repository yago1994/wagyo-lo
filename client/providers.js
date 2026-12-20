// Calls Claude or OpenAI straight from the visitor's browser with their own
// API key, using the official SDKs. `npm run build` bundles this file (with
// the SDKs) into public/vendor/providers.js, which the page imports.
//
// The key goes only from this browser to Anthropic or OpenAI: no server of
// ours sees it. That is why the SDKs' browser opt-in (dangerouslyAllowBrowser)
// is on: the key is the visitor's own, typed into their own browser.
// Each SDK is loaded only when a build first uses it (bundled as its own chunk).
const loadAnthropic = () => import("@anthropic-ai/sdk").then((m) => m.default);
const loadOpenAI = () => import("openai").then((m) => m.default);

export const DEFAULT_MODELS = { claude: "claude-opus-5-5", openai: "gpt-6.2-sol" };

const CLAUDE_EFFORT = "low"; // quick builds; the brick format needs little thinking
const TIMEOUT_MS = 240000;

// Claude models that accept the server-side refusal fallback ("default" form).
const FALLBACK_MODELS = new Set([
  "claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5",
]);

// Our own error codes, read by the page to show a helpful message.
function codedError(code, cause) {
  const err = new Error(code);
  err.cause = cause;
  return err;
}

export async function generate({ provider, apiKey, model, system, userMessage }) {
  if (provider === "openai") {
    return runOpenAI({ apiKey, model: model || DEFAULT_MODELS.openai, system, userMessage });
  }
  return runClaude({ apiKey, model: model || DEFAULT_MODELS.claude, system, userMessage });
}

async function runClaude({ apiKey, model, system, userMessage }) {
  const Anthropic = await loadAnthropic();
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, timeout: TIMEOUT_MS, maxRetries: 1 });
  const params = {
    model,
    max_tokens: 32000,
    output_config: { effort: CLAUDE_EFFORT },
    system,
    messages: [{ role: "user", content: userMessage }],
  };
  if (FALLBACK_MODELS.has(model)) {
    // If the model declines, the API retries on a suitable fallback model.
    params.betas = ["server-side-fallback-2026-07-01"];
    params.fallbacks = "default";
  }

  let message;
  try {
    // Streaming keeps long generations from hitting HTTP timeouts.
    message = await client.beta.messages.stream(params).finalMessage();
  } catch (err) {
    throw providerError(err, Anthropic);
  }
  if (message.stop_reason === "refusal") {
    throw codedError("refused");
  }
  return message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

async function runOpenAI({ apiKey, model, system, userMessage }) {
  const OpenAI = await loadOpenAI();
  const client = new OpenAI({ apiKey, dangerouslyAllowBrowser: true, timeout: TIMEOUT_MS, maxRetries: 1 });
  try {
    const response = await client.responses.create({ model, instructions: system, input: userMessage });
    return response.output_text || "";
  } catch (err) {
    // OpenAI's error replies (a wrong key, no credit) lack the header browsers
    // need to read them, so the browser reports them as a failed connection.
    if (err instanceof OpenAI.APIConnectionError && !(err instanceof OpenAI.APIConnectionTimeoutError) &&
        navigator.onLine !== false) {
      throw codedError("openai_rejected", err);
    }
    throw providerError(err, OpenAI);
  }
}

function providerError(err, SDK) {
  if (err instanceof SDK.AuthenticationError || err instanceof SDK.PermissionDeniedError) {
    return codedError("bad_key", err);
  }
  if (err instanceof SDK.NotFoundError) {
    return codedError("bad_model", err);
  }
  if (err instanceof SDK.RateLimitError) {
    return codedError("rate_limited", err);
  }
  if (err instanceof SDK.APIConnectionTimeoutError) {
    return codedError("timeout", err);
  }
  if (err instanceof SDK.APIConnectionError) {
    return codedError("network", err);
  }
  return codedError("server", err);
}
