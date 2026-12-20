// Generates brick lists with the local Claude Code CLI in headless mode
// (`claude -p`), using this computer's `claude` login. This is only for running
// the app with `npm start`: visitors with their own API key call Claude or
// OpenAI straight from the browser (see public/providers-entry.js), so their
// keys never reach this server. Set WAGYO_LOCAL_CLAUDE=off to disable it.
const { spawn } = require("child_process");
const os = require("os");
const fs = require("fs");
const path = require("path");

// The Builder's instructions, shared with the browser (which uses them when a
// visitor builds with their own key).
const DEFAULT_SYSTEM_PROMPT = fs.readFileSync(path.join(__dirname, "public", "builder-prompt.txt"), "utf8").trim();

const CLAUDE_BIN = process.env.WAGYO_CLAUDE_BIN || "claude";
const CLAUDE_MODEL = process.env.WAGYO_MODEL || "claude-opus-5-5";
const CLAUDE_EFFORT = process.env.WAGYO_EFFORT || "low";
const TIMEOUT_MS = parseInt(process.env.WAGYO_TIMEOUT_MS, 10) || 240000; // big builds (~300 bricks) can take 2+ minutes
const LOCAL_CLAUDE_ENABLED = !/^(off|false|0|no)$/i.test(process.env.WAGYO_LOCAL_CLAUDE || "");

function codedError(message, code, cause) {
  const err = new Error(message);
  err.code = code;
  if (cause) err.cause = cause;
  return err;
}

function runClaude(userMessage) {
  return new Promise((resolve, reject) => {
    const args = [
      "-p",
      "--output-format", "json",
      "--model", CLAUDE_MODEL,
      "--effort", CLAUDE_EFFORT,
      "--system-prompt", DEFAULT_SYSTEM_PROMPT,
      "--tools", "",
      "--strict-mcp-config",
      "--no-session-persistence",
    ];

    // Force the CLI to use the logged-in Claude account (`claude auth login`,
    // or CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`) rather than any API
    // key in the environment. Also drop variables a parent Claude Code session
    // injects, so the server behaves the same however it was started.
    const env = {};
    for (const [key, value] of Object.entries(process.env)) {
      const sessionVar =
        key === "CLAUDECODE" ||
        key === "CLAUDE_PID" ||
        key === "CLAUDE_EFFORT" ||
        (key.startsWith("CLAUDE_CODE_") && key !== "CLAUDE_CODE_OAUTH_TOKEN") ||
        key.startsWith("CLAUDE_AGENT_SDK_") ||
        key.startsWith("ANTHROPIC_");
      if (!sessionVar) env[key] = value;
    }

    const child = spawn(CLAUDE_BIN, args, {
      cwd: os.tmpdir(), // keep the repo's files/settings out of the model's context
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, TIMEOUT_MS);

    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));

    child.on("error", (err) => {
      clearTimeout(timer);
      // No claude CLI on this machine: the visitor has to bring a key.
      const code = err.code === "ENOENT" ? "NEEDS_KEY" : "MODEL_ERROR";
      reject(codedError(`Could not start "${CLAUDE_BIN}": ${err.message}`, code, err));
    });

    child.on("close", (code) => {
      clearTimeout(timer);

      if (timedOut) {
        const err = new Error(`Claude timed out after ${TIMEOUT_MS} ms`);
        err.code = "MODEL_TIMEOUT";
        reject(err);
        return;
      }

      let parsed;
      try {
        parsed = JSON.parse(stdout);
      } catch (e) {
        const err = new Error(
          `Claude CLI exited with code ${code}: ${stderr.trim() || stdout.trim() || "no output"}`
        );
        err.code = "MODEL_ERROR";
        reject(err);
        return;
      }

      if (code !== 0 || parsed.is_error) {
        const detail = parsed.result || stderr.trim();
        // An expired or missing login means the visitor needs their own key.
        const loginProblem = /log ?in|logged|auth|credential|api key/i.test(detail);
        reject(codedError(`Claude request failed: ${detail}`, loginProblem ? "NEEDS_KEY" : "MODEL_ERROR"));
        return;
      }

      resolve(parsed.result || "");
    });

    child.stdin.end(userMessage);
  });
}

function runModel(userMessage) {
  if (!LOCAL_CLAUDE_ENABLED) {
    return Promise.reject(codedError("Local Claude login is turned off", "NEEDS_KEY"));
  }
  return runClaude(userMessage);
}

// Models sometimes wrap markup in ```html fences; the client expects raw tags.
function stripCodeFences(text) {
  const fenced = text.match(/```(?:html|xml)?\s*\n([\s\S]*?)```/i);
  return fenced ? fenced[1].trim() : text.trim();
}

async function api_request(prompt, revise_bool, previous_prompt_result) {
  let userMessage;

  if (revise_bool === true) {
    userMessage =
      `Revise this build so it matches the new request.\n\nNew request: ${prompt}\n\n` +
      `Previous brick list:\n${previous_prompt_result}`;
  } else {
    userMessage = `Build: ${prompt}`;
  }

  console.log("Outbound Claude request", {
    model: CLAUDE_MODEL,
    revise: revise_bool,
    prompt,
    previousPromptLength: previous_prompt_result ? previous_prompt_result.length : 0,
  });

  const started = Date.now();
  try {
    let responseText = stripCodeFences(await runModel(userMessage));
    if (!responseText) {
      // The CLI occasionally reports success with an empty reply; one retry
      // almost always fixes it.
      console.warn("Claude returned an empty reply; retrying once");
      responseText = stripCodeFences(await runModel(userMessage));
    }
    console.log("Claude response received", {
      characters: responseText.length,
      ms: Date.now() - started,
    });
    if (!responseText) {
      const err = new Error("Claude returned an empty reply");
      err.code = "MODEL_ERROR";
      throw err;
    }
    return responseText;
  } catch (error) {
    console.error("Claude request failed", { code: error.code, message: error.message });
    throw error;
  }
}

api_request.localClaudeEnabled = LOCAL_CLAUDE_ENABLED;
api_request.model = CLAUDE_MODEL;

module.exports = api_request;
