/**
 * This is the main Node.js server script for your project
 * Check out the two endpoints this back-end API provides in fastify.get and fastify.post below
 */

require("dotenv").config();

const path = require("path");
const api_request = require("./api_request.js");

// Require the fastify framework and instantiate it
const fastify = require("fastify")({
  // Set this to true for detailed logging:
  logger: false,
});

// Setup our static files
fastify.register(require("@fastify/static"), {
  root: path.join(__dirname, "public"),
  prefix: "/", // optional: default '/'
});

// Formbody lets us parse incoming forms
fastify.register(require("@fastify/formbody"));

// View is a templating manager for fastify
fastify.register(require("@fastify/view"), {
  engine: {
    handlebars: require("handlebars"),
  },
});

// Load and parse SEO data
const seo = require("./src/seo.json");

const PORT = parseInt(process.env.PORT, 10) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_URL = process.env.PUBLIC_URL;

if (!seo.url || seo.url === "glitch-default") {
  const localHost = HOST === "0.0.0.0" ? "localhost" : HOST;
  seo.url = PUBLIC_URL || `http://${localHost}:${PORT}`;
}

/**
 * Our home page route
 *
 * Returns src/pages/index.hbs with data built into it
 */
fastify.get("/", function (request, reply) {
  // params is an object we'll pass to our handlebars template
  let params = { seo: seo };

  // The Handlebars code will be able to access the parameter values and build them into the page
  return reply.view("/src/pages/index.hbs", params);
});

// Tells the page whether builds can run on this server's own claude login,
// or whether visitors must bring an API key. Never includes any key.
fastify.get("/config", function (request, reply) {
  reply.send({ localClaude: api_request.localClaudeEnabled, defaults: api_request.defaults });
});

// A visitor's own key arrives in request headers (never the body, so it can't
// end up in logs that print the body). It is used for this request only.
const PROVIDERS = new Set(["claude", "openai"]);

function readCredentials(request) {
  const apiKey = String(request.headers["x-wagyo-api-key"] || "").trim();
  if (!apiKey || apiKey.length > 400) {
    return null;
  }
  const provider = String(request.headers["x-wagyo-provider"] || "claude").toLowerCase();
  const model = String(request.headers["x-wagyo-model"] || "").trim();
  return {
    provider: PROVIDERS.has(provider) ? provider : "claude",
    apiKey,
    model: /^[\w.:\-\/]{1,80}$/.test(model) ? model : "",
  };
}

/**
 * Our POST route to handle and react to form submissions
 *
 * Accepts body data indicating the user choice
 
 // MAKE THE API CALL REQUESTS HERE AND PASS THE CONTENT TO THE CLIENT-SIDE
 */
fastify.post("/", function (request, reply) {
  // Build the params object to pass to the template
  let params = { seo: seo };
  
  console.log("triggered");

  let prompt = request.body.user_prompt;
  let revise = request.body.revise_bool;
  let previous_prompt = request.body.previous_prompt;
  let includes_scene = request.body.includes_scene;
  console.log("Incoming request body", {
    prompt,
    revise,
    hasPreviousPrompt: Boolean(previous_prompt),
    includes_scene,
  });
  
  // Need to detect if revise is true or false
  // API CALL AND GET RESULTS NEED TO HAPPEN HERE
    
  // Send api to HTML
  sendResultToHTML(reply, prompt, revise, previous_prompt, includes_scene, readCredentials(request));
  
  // The Handlebars template will use the parameter values to update the page with the chosen color
  // reply.view("/src/pages/index.hbs", params);
  // reply.send({ result: testresult });
});

// Run the server and report out to the logs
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

// Asynchronous function to wait for the API call to be finalized
// Error codes from api_request.js -> HTTP status and the error the page reads.
const ERROR_RESPONSES = {
  MODEL_TIMEOUT: [504, "model_timeout"],
  NEEDS_KEY: [401, "needs_key"],
  BAD_KEY: [401, "bad_key"],
  BAD_MODEL: [400, "bad_model"],
  RATE_LIMITED: [429, "rate_limited"],
  MODEL_REFUSED: [422, "refused"],
};

async function sendResultToHTML(reply, prompt, revise_bool, previous_prompt, includes_scene, credentials) {
  try {
    const testresult = await api_request(
      prompt,
      revise_bool,
      previous_prompt,
      includes_scene,
      credentials
    );

    // This works!
    reply.send({ result: testresult});
  } catch (error) {
    const known = ERROR_RESPONSES[error?.code];
    if (known) {
      reply.status(known[0]).send({ error: known[1] });
      return;
    }

    console.error("Failed to fulfil Claude request", {
      message: error?.message,
      code: error?.code,
    });
    reply.status(500).send({ error: "model_error" });
  }
}