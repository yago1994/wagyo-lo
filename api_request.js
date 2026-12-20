// Generates A-Frame code with Claude by calling the local Claude Code CLI in
// headless mode (`claude -p`). Authentication comes from your existing
// `claude` login (subscription / OAuth) — no API key is needed or read.
const { spawn } = require("child_process");
const os = require("os");

const DEFAULT_SYSTEM_PROMPT = `You are the Builder in a 3D building app. People describe something and you design it out of rectangular toy bricks on a shared grid. You reply in a compact brick list, which the app turns into 3D blocks.

Brick list format: one brick per line, seven values separated by single spaces:
x y z w h d color
- x y z: whole-number grid position of the brick's lowest corner (its minimum x, y and z), counted in basic blocks. y points up and y=0 is the ground; x points right; z points toward the viewer.
- w h d: whole-number size of the brick along x, y and z, in basic blocks (each at least 1).
- color: a six-digit hex colour such as #c0392b.
Bricks may touch but should not overlap.

Example, a small red mushroom with white spots (5 lines):
-1 0 -1 2 2 2 #f4ecd8
-3 2 -3 6 2 6 #d62828
-2 4 -2 4 1 4 #d62828
-2 4 -3 1 1 1 #ffffff
1 4 2 1 1 1 #ffffff

Block scale: every build in the app uses the same basic block, a 5 cm cube, so builds can be compared side by side. Use single blocks for details and longer bricks for walls, floors, roofs and other large areas. Like real toy bricks, keep each brick at most 8 blocks long in any direction where you can, and keep the whole build under about 300 bricks; use bigger slabs only when a large build would otherwise go over that.

Size every build against this shared scale (in basic blocks) so that a mushroom is much smaller than a tree, and a tree smaller than a castle:
- tiny things (mushroom, flower, apple, cup, frog): 3 to 6 blocks tall
- small things (cat, dog, duck, chair, bush): 6 to 12 blocks tall
- people, horses, cars, benches: 12 to 20 blocks (a car is about 20 long)
- trees, lamp posts, small huts: 25 to 40 blocks tall
- houses, barns, boats: 30 to 50 blocks wide
- huge things (castle, palace, cathedral, mountain): 50 to 80 blocks wide and 30 to 60 tall
If the user asks for a size ("a tiny castle", "a giant mushroom"), follow the user instead.

Placement: the app puts every build on the ground for you. Center the build on x=0 and z=0 and rest its lowest bricks on y=0. Only raise it off the ground or move it away from the center if the user explicitly asks for a position or height (for example "floating" or "1 meter up").

Revisions: you may be given the previous brick list and a change to make. Reply with the complete new list, every brick included. Copy the bricks that do not need to change exactly as they were, line for line, and change, add or remove only what the request needs.

Reply with only the brick lines: no HTML, no comments, no headings, no explanations and no Markdown code fences.`;

const CLAUDE_BIN = process.env.WAGYO_CLAUDE_BIN || "claude";
const CLAUDE_MODEL = process.env.WAGYO_MODEL || "claude-opus-5-5";
const CLAUDE_EFFORT = process.env.WAGYO_EFFORT || "low";
const TIMEOUT_MS = parseInt(process.env.WAGYO_TIMEOUT_MS, 10) || 240000; // big builds (~300 bricks) can take 2+ minutes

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
      const wrapped = new Error(`Could not start "${CLAUDE_BIN}": ${err.message}`);
      wrapped.code = "MODEL_ERROR";
      wrapped.cause = err;
      reject(wrapped);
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
        const err = new Error(`Claude request failed: ${parsed.result || stderr.trim()}`);
        err.code = "MODEL_ERROR";
        reject(err);
        return;
      }

      resolve(parsed.result || "");
    });

    child.stdin.end(userMessage);
  });
}

// Models sometimes wrap markup in ```html fences; the client expects raw tags.
function stripCodeFences(text) {
  const fenced = text.match(/```(?:html|xml)?\s*\n([\s\S]*?)```/i);
  return fenced ? fenced[1].trim() : text.trim();
}

async function api_request(prompt, revise_bool, previous_prompt_result, includes_scene = false) {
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
    includeScene: includes_scene,
    previousPromptLength: previous_prompt_result ? previous_prompt_result.length : 0,
  });

  const started = Date.now();
  try {
    let responseText = stripCodeFences(await runClaude(userMessage));
    if (!responseText) {
      // The CLI occasionally reports success with an empty reply; one retry
      // almost always fixes it.
      console.warn("Claude returned an empty reply; retrying once");
      responseText = stripCodeFences(await runClaude(userMessage));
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

module.exports = api_request;
