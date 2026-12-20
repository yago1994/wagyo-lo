// Bring-your-own-key panel.
//
// Visitors can paste a Claude (Anthropic) or OpenAI API key. It is kept in
// this browser only: sessionStorage by default (gone when the tab closes), or
// localStorage if they tick "Remember on this device". Each build request
// sends it to this app's server in a header; the server passes it straight
// to the provider and never stores or logs it.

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

let serverConfig = { localClaude: true, defaults: { claude: "claude-opus-5-5", openai: "" } };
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
  } else if (serverConfig.localClaude) {
    link.textContent = "Builds use: this computer's Claude login · Use my own key";
  } else {
    link.textContent = "Add your Claude or OpenAI API key to start building";
  }
}

function refreshPlaceholders() {
  const provider = providerSelect.value;
  keyInput.placeholder = PLACEHOLDERS[provider];
  modelInput.placeholder = serverConfig.defaults[provider] || "default";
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

// Headers to add to a build request (empty when no key is set).
export function keyHeaders() {
  if (!saved) {
    return {};
  }
  const headers = { "X-Wagyo-Provider": saved.provider, "X-Wagyo-Api-Key": saved.apiKey };
  if (saved.model) {
    headers["X-Wagyo-Model"] = saved.model;
  }
  return headers;
}

export function hasKey() {
  return !!saved;
}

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

fetch("/config")
  .then((res) => (res.ok ? res.json() : null))
  .then((config) => {
    if (config) {
      serverConfig = config;
    }
    refreshLink();
    refreshPlaceholders();
  })
  .catch(() => refreshLink());

refreshLink();
