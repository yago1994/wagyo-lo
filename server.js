/**
 * Local server for Wagyo Lo (`npm start`).
 *
 * The app itself is a static page in public/ (that is what GitHub Pages
 * hosts). Visitors who bring their own Claude or OpenAI key call those APIs
 * straight from the browser. This server adds one thing on top: building
 * with this computer's `claude` login, so you can use the app without a key.
 *
 *   GET  /        the static page (public/index.html) and its assets
 *   GET  /config  whether builds can use the local claude login
 *   POST /build   generate or revise a build with the local claude login
 */

require("dotenv").config();

const path = require("path");
const api_request = require("./api_request.js");

const fastify = require("fastify")({ logger: false });

fastify.register(require("@fastify/static"), {
  root: path.join(__dirname, "public"),
  prefix: "/",
});

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_URL = process.env.PUBLIC_URL;

// The page asks this to decide whether it can build without a key.
fastify.get("/config", function (request, reply) {
  reply.send({ localClaude: api_request.localClaudeEnabled, model: api_request.model });
});

// Error codes from api_request.js -> HTTP status and the error the page reads.
const ERROR_RESPONSES = {
  MODEL_TIMEOUT: [504, "model_timeout"],
  NEEDS_KEY: [401, "needs_key"],
};

fastify.post("/build", async function (request, reply) {
  const { user_prompt: prompt, revise_bool: revise, previous_prompt: previous } = request.body || {};
  console.log("Incoming build request", { prompt, revise, hasPreviousPrompt: Boolean(previous) });

  try {
    const result = await api_request(prompt, revise === true, previous);
    return { result };
  } catch (error) {
    const known = ERROR_RESPONSES[error?.code];
    if (known) {
      reply.status(known[0]);
      return { error: known[1] };
    }
    console.error("Failed to fulfil Claude request", { message: error?.message, code: error?.code });
    reply.status(500);
    return { error: "model_error" };
  }
});

fastify.listen({ port: PORT, host: HOST }, function (err, address) {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  const announcedHost = HOST === "0.0.0.0" ? "localhost" : HOST;
  const resolvedUrl = PUBLIC_URL || `http://${announcedHost}:${PORT}`;
  console.log(`Server running at ${resolvedUrl}`);
  if (resolvedUrl !== address) {
    console.log(`Bound address: ${address}`);
  }
});
