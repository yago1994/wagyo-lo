# Wagyo Lo

Wagyo Lo is a Fastify application that renders a Handlebars view and exposes a JSON endpoint for generating and revising A-Frame code with Claude. Users type a prompt ("a small tree"), Claude replies with a compact brick list (one `x y z w h d #colour` line per brick, in 5 cm basic blocks), and the page turns it into blocks in an AR-capable 3D scene where it can be dragged around and iteratively revised. Prompts, results and 👍 ratings are logged to a Firebase Realtime Database (`public/firebase.js`).

## Requirements

- Node.js 18 or later (22+ recommended for the OpenAI SDK)
- One of these, for generating builds:
  - The [Claude Code](https://claude.com/claude-code) CLI installed and logged in on the server (`claude` on your PATH). The server calls `claude -p` in headless mode with that login; no API key is needed.
  - Or each visitor brings their own key: click **"Use my own key"** under the prompt and paste a Claude (Anthropic) or OpenAI API key.

## Using your own API key

The key panel (under **Send!**) takes a provider, an API key and an optional model. The key stays in the visitor's browser — in `sessionStorage` (forgotten when the tab closes) or, with **Remember on this device**, in `localStorage`. Each build request sends it to this app's server in an `X-Wagyo-Api-Key` header; the server passes it straight to Anthropic or OpenAI through their official SDKs and never stores or logs it. Serve the app over HTTPS when it is public.

When the server has no usable `claude` login (or `WAGYO_LOCAL_CLAUDE=off`), the page asks for a key before building. Set `WAGYO_LOCAL_CLAUDE=off` on any public deployment, otherwise visitors without a key build on the host's Claude account.

## Getting Started

1. Install dependencies and start the local server:

   ```bash
   npm install
   npm start
   ```

2. Visit `http://localhost:3000` to access the UI. The root route renders `index.hbs`, which includes the input form and client scripts under `public/`.

3. Submitting the form triggers the client logic in `public/ui-control.js`, which shows a loading state and sends the prompt to the Fastify POST endpoint (`/`). The server logs the inbound payload, sends it to Claude via the `claude` CLI, and returns the generated code as JSON.

4. The API response is parsed client-side, converted into DOM nodes, and injected into the live A-Frame scene. Revisions pass the previous response back to the server so Claude can build upon existing code.

To change the network address, export `PORT`, `HOST`, or `PUBLIC_URL` before running `npm start`.

## Project Layout

- `server.js` – Fastify setup, routing, request logging, and template rendering.
- `api_request.js` – Server-side helper that builds the prompt and runs `claude -p` (headless Claude Code) to generate the brick list.
- `public/` – Static assets (A-Frame scene, client scripts, styles, sounds).
- `src/pages/index.hbs` – Handlebars template rendered for the root route.
- `src/seo.json` – Metadata injected into the template.

## Environment

No API key is required on the server. Optional variables (put them in `.env` or export them):

| Variable | Default | Purpose |
|---|---|---|
| `WAGYO_MODEL` | `claude-opus-5-5` | Claude model, for the local CLI and for visitors' Claude keys |
| `WAGYO_OPENAI_MODEL` | `gpt-6.2-sol` | Default model for visitors' OpenAI keys |
| `WAGYO_LOCAL_CLAUDE` | `on` | `off` stops keyless builds on the server's own `claude` login |
| `WAGYO_EFFORT` | `low` | Effort level (`low`…`max`); low keeps generations quick |
| `WAGYO_TIMEOUT_MS` | `240000` | Server-side timeout per generation |
| `WAGYO_CLAUDE_BIN` | `claude` | Path to the Claude Code CLI |
| `PORT` / `HOST` / `PUBLIC_URL` | `3000` / `0.0.0.0` / – | Network address |

`ANTHROPIC_*` variables (including `ANTHROPIC_API_KEY`) are deliberately not passed to the CLI, so it always uses your Claude login. If the login expires, run `claude auth login` again; for an unattended server, run `claude setup-token` and set `CLAUDE_CODE_OAUTH_TOKEN`.

The original OpenAI implementation is preserved on the `archive/openai-original` branch.
