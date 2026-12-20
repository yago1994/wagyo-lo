import { saveData } from "./firebase.js";
import { playPing, playSwoosh, playError } from "./sounds.js";

const THREE = AFRAME.THREE;

const promptForm = document.getElementById("submission-form");
const promptInput = document.getElementById("user_prompt");
const sendBtn = document.getElementById("send-btn");
const errorLine = document.getElementById("error-line");
const likeBtn = document.getElementById("positive-rating");

const selectionForm = document.getElementById("selection-form");
const selectedPrompt = document.getElementById("selected_prompt");
const reviseBtn = document.getElementById("revise-btn");
const selectionClose = document.getElementById("selection-close");

const sceneEl = document.querySelector("a-scene");
const builderEl = document.getElementById("builder");
const groundEl = document.getElementById("ground");

// New builds are placed on the ground, centred at x = 0, a little in front of the viewer.
const SPAWN_X = 0;
const SPAWN_Z = -1.1;

// Prompts that ask for a particular position/height keep the model's own placement
// instead of being snapped onto the ground.
const EXPLICIT_PLACEMENT =
  /\b(float(s|ing)?|hover(s|ing)?|fly(ing)?|flies|levitat\w*|in the (air|sky)|above|up high|high up|suspended|hanging|position(ed)?|at \(?-?\d)/i;

// Elements a reply should never add to the scene (they would replace the camera,
// sky or the default lighting).
const STRIPPED_TAGS = "a-camera, [camera], a-sky, [sky], a-light, [light], a-assets, a-scene, script";

const builds = [];
let selected = null;
let busy = false;
let iteration = 0;

function groundY() {
  return groundEl ? groundEl.object3D.position.y : -0.5;
}

// ----- UI helpers -----------------------------------------------------------

function showError(message) {
  errorLine.textContent = message;
  errorLine.hidden = !message;
}

function setBusy(isBusy, button) {
  busy = isBusy;
  sendBtn.disabled = isBusy;
  reviseBtn.disabled = isBusy;
  if (button) {
    button.dataset.label = button.dataset.label || button.textContent;
    button.textContent = isBusy ? "Building…" : button.dataset.label;
  }
  builderEl.setAttribute("builder-face", "state", isBusy ? "thinking" : "waiting");
}

function likeTarget() {
  return selected || builds[builds.length - 1] || null;
}

function refreshLikeButton() {
  const target = likeTarget();
  likeBtn.hidden = !target;
  if (!target) {
    return;
  }
  likeBtn.textContent = target.liked ? "Thanks! 🌟" : "Like this build? 👍";
  likeBtn.classList.toggle("liked", Boolean(target.liked));
  likeBtn.style.color = target.liked ? "#ffffff" : "#333333";
  likeBtn.style.backgroundColor = target.liked ? "#86b8c1" : "rgba(255,255,255,0.8)";
}

// ----- Talking to the server -------------------------------------------------

async function requestBuild(body) {
  let response;
  try {
    response = await fetch("/", {
      method: "POST",
      headers: { "Content-Type": "application/json;charset=UTF-8" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(130000),
    });
  } catch (err) {
    throw new Error(err.name === "TimeoutError" ? "timeout" : "network");
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error === "model_timeout" ? "timeout" : "server");
  }
  return payload.result || "";
}

function failureMessage(err) {
  return err.message === "timeout"
    ? "The Builder took too long. Try a shorter prompt or send it again."
    : "Something went wrong while talking to the Builder. Please try again.";
}

// ----- Turning a reply into scene content -----------------------------------

// Returns the inner A-Frame markup of a reply (without the <a-scene> wrapper),
// cleaned of anything that should not be added to the scene.
function extractMarkup(reply) {
  const sceneMatch = reply.match(/<a-scene[^>]*>([\s\S]*?)<\/a-scene>/i);
  const container = document.createElement("div");
  container.innerHTML = sceneMatch ? sceneMatch[1] : reply;
  container.querySelectorAll(STRIPPED_TAGS).forEach((el) => el.remove());
  return container.innerHTML.trim();
}

function makeWrapper(markup) {
  const wrapper = document.createElement("a-entity");
  wrapper.classList.add("assembly-content-wrapper");
  wrapper.innerHTML = markup;
  return wrapper;
}

function makeLabel(text) {
  const label = document.createElement("a-entity");
  label.setAttribute("text", { value: text, align: "center", color: "#333333", width: 0.6, wrapCount: 28 });
  label.setAttribute("geometry", "primitive: plane; height: 0.1; width: 0.66");
  label.setAttribute("material", "color: #ffffff; opacity: 0.88");
  label.setAttribute("position", "0 1 0");
  label.setAttribute("visible", "false");
  return label;
}

function makeSelectionRing() {
  const ring = document.createElement("a-ring");
  ring.setAttribute("rotation", "-90 0 0");
  ring.setAttribute("position", "0 0.004 0");
  ring.setAttribute("radius-inner", 0.25);
  ring.setAttribute("radius-outer", 0.28);
  ring.setAttribute("material", "shader: flat; color: #ffd166; opacity: 0.9; transparent: true");
  ring.setAttribute("visible", "false");
  return ring;
}

// Waits for the build's boxes to exist, then (unless the prompt asked for a
// specific position) moves them so the bottom sits on the ground and the build is
// centred on the spawn point. Also places the label above and sizes the ring.
function fitBuild(build, snapToGround, attemptsLeft = 20) {
  const wrapper = build.wrapper;
  if (!wrapper.hasLoaded) {
    wrapper.addEventListener("loaded", () => fitBuild(build, snapToGround, attemptsLeft), { once: true });
    return;
  }

  const root = build.el.object3D;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrapper.object3D);

  if (box.isEmpty() || !isFinite(box.min.y)) {
    if (attemptsLeft > 0) {
      setTimeout(() => fitBuild(build, snapToGround, attemptsLeft - 1), 50);
    }
    return;
  }

  // Box3 is in world space; the build root has no rotation or scale when placed.
  const rootPos = new THREE.Vector3();
  root.getWorldPosition(rootPos);
  box.min.sub(rootPos);
  box.max.sub(rootPos);

  if (snapToGround) {
    const centerX = (box.min.x + box.max.x) / 2;
    const centerZ = (box.min.z + box.max.z) / 2;
    const shift = new THREE.Vector3(-centerX, -box.min.y, -centerZ);
    wrapper.object3D.position.add(shift);
    box.min.add(shift);
    box.max.add(shift);
  }

  build.label.setAttribute("position", `0 ${box.max.y + 0.15} 0`);
  const halfSpan = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
  build.ring.setAttribute("radius-inner", halfSpan + 0.06);
  build.ring.setAttribute("radius-outer", halfSpan + 0.09);
}

// ----- Builds ---------------------------------------------------------------

function createBuild(prompt, markup) {
  const el = document.createElement("a-entity");
  el.setAttribute("movable-group", "");
  el.classList.add("generated-assembly");
  el.setAttribute("position", `${SPAWN_X} ${groundY()} ${SPAWN_Z}`);

  const build = {
    el,
    wrapper: makeWrapper(markup),
    label: makeLabel(prompt),
    ring: makeSelectionRing(),
    prompt,
    code: markup,
    iteration: iteration++,
    liked: false,
  };

  el.appendChild(build.wrapper);
  el.appendChild(build.label);
  el.appendChild(build.ring);

  el.addEventListener("mouseenter", () => build.label.setAttribute("visible", "true"));
  el.addEventListener("mouseleave", () => {
    if (selected !== build) {
      build.label.setAttribute("visible", "false");
    }
  });
  el.addEventListener("assembly-clicked", () => select(build));
  el.addEventListener("assembly-removed", () => {
    builds.splice(builds.indexOf(build), 1);
    if (selected === build) {
      select(null);
    } else {
      refreshLikeButton();
    }
  });

  sceneEl.appendChild(el);
  builds.push(build);
  fitBuild(build, !EXPLICIT_PLACEMENT.test(prompt));
  return build;
}

function replaceBuildContent(build, prompt, markup) {
  build.el.removeChild(build.wrapper);
  build.wrapper = makeWrapper(markup);
  build.el.insertBefore(build.wrapper, build.label);
  build.prompt = prompt;
  build.code = markup;
  build.iteration = iteration++;
  build.liked = false;
  build.label.setAttribute("text", "value", prompt);
  fitBuild(build, !EXPLICIT_PLACEMENT.test(prompt));
}

function select(build) {
  if (selected && selected !== build) {
    selected.ring.setAttribute("visible", "false");
    selected.label.setAttribute("visible", "false");
  }
  selected = build;

  if (build) {
    build.ring.setAttribute("visible", "true");
    build.label.setAttribute("visible", "true");
    selectedPrompt.value = build.prompt;
    selectionForm.hidden = false;
  } else {
    selectionForm.hidden = true;
  }
  refreshLikeButton();
}

// ----- Events ---------------------------------------------------------------

promptForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prompt = promptInput.value.trim();
  if (!prompt || busy) {
    return;
  }

  playPing();
  showError("");
  setBusy(true, sendBtn);

  try {
    const reply = await requestBuild({ user_prompt: prompt, revise_bool: false });
    const markup = extractMarkup(reply);
    if (!markup) {
      throw new Error("empty");
    }
    const build = createBuild(prompt, markup);
    playSwoosh();
    saveData(prompt, reply, build.iteration);
    promptInput.value = "";
    select(null);
  } catch (err) {
    console.error("Build failed", err);
    playError();
    showError(failureMessage(err));
  } finally {
    setBusy(false, sendBtn);
  }
});

selectionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const build = selected;
  const newPrompt = selectedPrompt.value.trim();
  if (!build || !newPrompt || busy) {
    return;
  }

  playPing();
  showError("");
  setBusy(true, reviseBtn);
  const previousPrompt = build.prompt;

  try {
    const reply = await requestBuild({
      user_prompt: newPrompt,
      revise_bool: true,
      previous_prompt: build.code,
      includes_scene: false,
    });
    const markup = extractMarkup(reply);
    if (!markup) {
      throw new Error("empty");
    }
    if (!builds.includes(build)) {
      return; // deleted while the revision was in progress
    }
    replaceBuildContent(build, newPrompt, markup);
    playSwoosh();
    saveData(previousPrompt, reply, build.iteration, false, true, newPrompt);
    if (selected === build) {
      selectedPrompt.value = build.prompt;
    }
    refreshLikeButton();
  } catch (err) {
    console.error("Revision failed", err);
    playError();
    showError(failureMessage(err));
  } finally {
    setBusy(false, reviseBtn);
  }
});

selectionClose.addEventListener("click", () => select(null));

window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    select(null);
  }
});

likeBtn.addEventListener("click", () => {
  const target = likeTarget();
  if (!target) {
    return;
  }
  target.liked = !target.liked;
  saveData(target.prompt, target.code, target.iteration, target.liked);
  refreshLikeButton();
});

// Starting state: empty prompt, nothing selected, Builder waiting.
promptForm.reset();
refreshLikeButton();
