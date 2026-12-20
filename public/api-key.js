// Bring-your-own-key panel.
//
// Visitors can paste a Claude (Anthropic) or OpenAI API key. It is kept in
// this browser only: sessionStorage by default (gone when the tab closes), or
// localStorage if they tick "Remember on this device". Builds then call the
// provider straight from this browser (public/vendor/providers.js), so the
// key is never sent anywhere else.
import { DEFAULT_MODELS } from "./vendor/providers.js";

const STORAGE_KEY = "wagyo.apiKey";
const PLACEHOLDERS = { claude: "sk-ant-…", openai: "sk-…" };
const PROVIDER_NAMES = { claude: "Claude", openai: "OpenAI" };

const form = document.getElementById("key-form");
const link = document.getElementById("key-link");
const closeBtn = document.getElementById("key-close");
const reasonLine = document.getElementById("key-reason");
const providerSelect = document.getElementById("key-provider");
const keyInput = document.getElementById("key-value");
const modelInput = document.getElementById("key-model");
const rememberBox = document.getElementById("key-remember");
const removeBtn = document.getElementById("key-remove");

// Whether a local server (`npm start`) can build with its own claude login.
// On a static host such as GitHub Pages there is no server, so visitors need a key.
let localClaude = false;
let saved = load();

function load() {
  for (const store of [sessionStorage, localStorage]) {
    try {
      const value = JSON.parse(store.getItem(STORAGE_KEY) || "null");
      if (value && value.apiKey) {
        return value;
      }
    } catch (err) {
      // ignore unreadable storage
    }
  }
  return null;
}

function store(value, remember) {
  sessionStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(STORAGE_KEY);
  if (value) {
    (remember ? localStorage : sessionStorage).setItem(STORAGE_KEY, JSON.stringify(value));
  }
}

function refreshLink() {
  if (saved) {
    const model = saved.model ? ` (${saved.model})` : "";
    link.textContent = `Builds use: your ${PROVIDER_NAMES[saved.provider]} key${model} · Change`;
  } else if (localClaude) {
    link.textContent = "Builds use: this computer's Claude login · Use my own key";
  } else {
    link.textContent = "Add your Claude or OpenAI API key to start building";
  }
}

function refreshPlaceholders() {
  const provider = providerSelect.value;
  keyInput.placeholder = PLACEHOLDERS[provider];
  modelInput.placeholder = DEFAULT_MODELS[provider] || "default";
}

// Opens the panel; `reason` explains why (e.g. the key was rejected).
export function openKeyPanel(reason = "") {
  reasonLine.textContent = reason;
  reasonLine.hidden = !reason;
  providerSelect.value = saved ? saved.provider : "claude";
  keyInput.value = saved ? saved.apiKey : "";
  modelInput.value = saved ? saved.model || "" : "";
  rememberBox.checked = !!(saved && localStorage.getItem(STORAGE_KEY));
  removeBtn.hidden = !saved;
  refreshPlaceholders();
  form.hidden = false;
  keyInput.focus();
}

function closeKeyPanel() {
  form.hidden = true;
}

// The visitor's saved key ({ provider, apiKey, model }), or null.
export function currentKey() {
  return saved;
}

// Resolves once we know whether a local claude login is available.
export const localClaudeReady = fetch("config")
  .then((res) => (res.ok ? res.json() : null))
  .then((config) => {
    localClaude = !!(config && config.localClaude);
  })
  .catch(() => {
    localClaude = false;
  })
  .then(() => {
    refreshLink();
    return localClaude;
  });

link.addEventListener("click", () => (form.hidden ? openKeyPanel() : closeKeyPanel()));
closeBtn.addEventListener("click", closeKeyPanel);
providerSelect.addEventListener("change", refreshPlaceholders);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const apiKey = keyInput.value.trim();
  if (!apiKey) {
    keyInput.focus();
    return;
  }
  saved = { provider: providerSelect.value, apiKey, model: modelInput.value.trim() };
  store(saved, rememberBox.checked);
  refreshLink();
  closeKeyPanel();
});

removeBtn.addEventListener("click", () => {
  saved = null;
  store(null);
  keyInput.value = "";
  refreshLink();
  closeKeyPanel();
});

refreshLink();
refreshPlaceholders();
