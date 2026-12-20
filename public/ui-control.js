import { saveData } from "./firebase.js";
import { playPing, playSwoosh, playError, playSnap } from "./sounds.js";
import { currentKey, localClaudeReady, openKeyPanel } from "./api-key.js";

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
const builderRig = document.getElementById("builder-rig");
const groundEl = document.getElementById("ground");

// ----- Layout ----------------------------------------------------------------

// The first build goes on the ground straight ahead; later ones take the nearest
// free spot around it.
const CENTER = { x: 0, z: -1.1 };
// Where the Builder rests between builds (matches #builder-rig in index.html).
const BUILDER_HOME = { x: 0.45, y: -0.14, z: -1.5 };
const GAP = 0.08; // minimum space between builds (m)
const GUESS_HALF = 0.3; // footprint half-size assumed before a build's real size is known

// Blocks fall from this high above their final spot (m).
const DROP_HEIGHT = 1.6;
// All of a build's drops start within this window, however many blocks it has,
// so the bigger the build, the more blocks are in the air at once.
const DROP_WINDOW_MS = 2200;
const MAX_DROP_GAP_MS = 110; // small builds still drop one after another

// While blocks fall, the Builder rises this much higher and tilts its face up
// toward the sky, as if summoning the build.
const SUMMON_RISE = 0.3;
const SUMMON_GAZE_DEG = 55;

// Prompts that ask for a particular position/height keep the model's own placement
// instead of being snapped onto the ground.
const EXPLICIT_PLACEMENT =
  /\b(float(s|ing)?|hover(s|ing)?|fly(ing)?|flies|levitat\w*|in the (air|sky)|above|up high|high up|suspended|hanging|position(ed)?|at \(?-?\d)/i;

// Elements a reply should never add to the scene (they would replace the camera,
// sky or the default lighting).
// Every build shares one basic block: a 5 cm cube. Box sizes are rounded to
// whole blocks and positions to the half-block grid, so a mushroom, a tree and
// a castle are all made of the same bricks and compare in size.
const UNIT = 0.05;

// The stage builds may occupy: on the ground, and wholly in front of the viewer.
// Bigger builds stand farther back so they can be seen whole.
const STAGE = { minX: -7.6, maxX: 7.6, minZ: -7.6, maxZ: -0.55 };
const VIEW_DISTANCE_PER_METRE = 0.6;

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
  likeBtn.style.color = target.liked ? "#ffffff" : "#333333";
  likeBtn.style.backgroundColor = target.liked ? "#86b8c1" : "rgba(255,255,255,0.8)";
}

// ----- The Builder -----------------------------------------------------------

function setBuilderMood(thinking) {
  builderEl.setAttribute("builder-face", "state", thinking ? "thinking" : "waiting");
}

function flyBuilder(x, y, z) {
  builderRig.setAttribute("glide", "target", `${x} ${y} ${z}`);
}

function startSummoning() {
  const t = builderRig.getAttribute("glide").target;
  flyBuilder(t.x, t.y + SUMMON_RISE, t.z);
  builderEl.setAttribute("builder-face", "gaze", SUMMON_GAZE_DEG);
}

function stopSummoning() {
  builderEl.setAttribute("builder-face", "gaze", 0);
}

// Hover above and a little behind a build spot, so falling blocks stay in view.
function flyBuilderOver(x, z, buildHeight = 0.4) {
  flyBuilder(x, groundY() + Math.max(0.75, buildHeight + 0.45), z - 0.35);
}

// Rest at home; if a build now stands there, hover just above it instead.
function sendBuilderHome() {
  let y = BUILDER_HOME.y;
  for (const build of builds) {
    if (!build.fitted) {
      continue;
    }
    const box = new THREE.Box3().setFromObject(build.wrapper.object3D);
    const under =
      BUILDER_HOME.x > box.min.x - 0.2 && BUILDER_HOME.x < box.max.x + 0.2 &&
      BUILDER_HOME.z > box.min.z - 0.2 && BUILDER_HOME.z < box.max.z + 0.2;
    if (under) {
      y = Math.max(y, box.max.y + 0.3);
    }
  }
  flyBuilder(BUILDER_HOME.x, y, BUILDER_HOME.z);
}

// ----- Placement ---------------------------------------------------------------

// Ground footprint (world x/z rectangle) of everything already in the scene.
function obstacles(ignore) {
  const rects = [];
  for (const build of builds) {
    if (build === ignore || !build.fitted) {
      continue;
    }
    const box = new THREE.Box3().setFromObject(build.wrapper.object3D);
    if (!box.isEmpty()) {
      rects.push({ minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z });
    }
  }
  return rects;
}

// Candidate spots: the centre first, then rings around it, nearest first. Only
// spots in front of the viewer and within reach are considered.
const CANDIDATES = (() => {
  const spots = [{ x: CENTER.x, z: CENTER.z, d: 0 }];
  for (let r = 0.4; r <= 6.4; r += 0.4) {
    const n = Math.max(8, Math.round((2 * Math.PI * r) / 0.35));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI;
      const x = CENTER.x + r * Math.sin(a);
      const z = CENTER.z + r * Math.cos(a);
      if (z <= -0.9 && z >= STAGE.minZ && x >= STAGE.minX && x <= STAGE.maxX) {
        // Rank by how far off to the side it looks from the viewer (radians),
        // then by distance from the centre, so builds stay in frame.
        spots.push({ x, z, d: Math.abs(Math.atan2(x, -z)) + 0.5 * r });
      }
    }
  }
  return spots.sort((a, b) => a.d - b.d);
})();

function fits(spot, local, rects) {
  const minX = spot.x + local.minX - GAP;
  const maxX = spot.x + local.maxX + GAP;
  const minZ = spot.z + local.minZ - GAP;
  const maxZ = spot.z + local.maxZ + GAP;
  return rects.every((r) => maxX <= r.minX || minX >= r.maxX || maxZ <= r.minZ || minZ >= r.maxZ);
}

// Horizontal angle range a ground rectangle covers as seen from the viewer.
function viewSpan(minX, maxX, minZ, maxZ) {
  const eye = new THREE.Vector3();
  if (sceneEl.camera) {
    sceneEl.camera.getWorldPosition(eye);
  }
  const angles = [
    [minX, minZ], [minX, maxZ], [maxX, minZ], [maxX, maxZ],
  ].map(([x, z]) => Math.atan2(x - eye.x, -(z - eye.z)));
  return [Math.min(...angles), Math.max(...angles)];
}

// True if a build at `spot` would neither hide nor be hidden behind another
// build from the viewer's position.
function inClearView(spot, local, rects) {
  const margin = 0.03; // radians
  const [a0, a1] = viewSpan(spot.x + local.minX, spot.x + local.maxX, spot.z + local.minZ, spot.z + local.maxZ);
  return rects.every((r) => {
    const [b0, b1] = viewSpan(r.minX, r.maxX, r.minZ, r.maxZ);
    return a1 + margin <= b0 || a0 - margin >= b1;
  });
}

// `local` is the build's footprint relative to its origin. Prefers spots that are
// free and in clear view, nearest the centre; tries `preferred` first so a build
// lands where the Builder was already waiting if that still works. When the view
// is full, any free spot will do.
// Builds must stay on the ground and in front of the viewer, with their front
// edge far enough away to see them whole.
function onStage(spot, local) {
  const size = Math.max(local.maxX - local.minX, local.maxZ - local.minZ, local.height || 0);
  const frontLimit = Math.min(STAGE.maxZ, -VIEW_DISTANCE_PER_METRE * size);
  return spot.x + local.minX >= STAGE.minX && spot.x + local.maxX <= STAGE.maxX &&
    spot.z + local.minZ >= STAGE.minZ && spot.z + local.maxZ <= frontLimit;
}

function findSpot(local, ignore, preferred) {
  const rects = obstacles(ignore);
  const free = (spot) => onStage(spot, local) && fits(spot, local, rects);
  const clear = (spot) => free(spot) && inClearView(spot, local, rects);
  if (preferred && clear(preferred)) {
    return preferred;
  }
  return CANDIDATES.find(clear) || (preferred && free(preferred) ? preferred : null) ||
    CANDIDATES.find(free) || CANDIDATES[0];
}

const GUESS_FOOTPRINT = { minX: -GUESS_HALF, maxX: GUESS_HALF, minZ: -GUESS_HALF, maxZ: GUESS_HALF, height: 0.6 };

// ----- Talking to the server -------------------------------------------------

// The Builder's instructions (shared with the local server).
let builderPrompt = null;
async function loadBuilderPrompt() {
  if (!builderPrompt) {
    const response = await fetch("builder-prompt.txt");
    if (!response.ok) {
      throw new Error("server");
    }
    builderPrompt = (await response.text()).trim();
  }
  return builderPrompt;
}

function buildMessage({ user_prompt, revise_bool, previous_prompt }) {
  return revise_bool
    ? `Revise this build so it matches the new request.\n\nNew request: ${user_prompt}\n\n` +
      `Previous brick list:\n${previous_prompt}`
    : `Build: ${user_prompt}`;
}

// With the visitor's own key, the browser calls Claude or OpenAI directly.
// Without one, a local server (`npm start`) can build with its claude login.
async function requestBuild(body) {
  const key = currentKey();
  if (key) {
    const [{ generate }, system] = await Promise.all([
      import("./vendor/providers.js"),
      loadBuilderPrompt(),
    ]);
    return generate({ ...key, system, userMessage: buildMessage(body) });
  }

  if (!(await localClaudeReady)) {
    throw new Error("needs_key");
  }

  let response;
  try {
    response = await fetch("build", {
      method: "POST",
      headers: { "Content-Type": "application/json;charset=UTF-8" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(250000), // a little longer than the server's 240 s limit
    });
  } catch (err) {
    throw new Error(err.name === "TimeoutError" ? "timeout" : "network");
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error === "model_timeout" ? "timeout" :
      payload.error === "needs_key" ? "needs_key" : "server");
  }
  return payload.result || "";
}

const FAILURE_MESSAGES = {
  timeout: "The Builder took too long. Try a shorter prompt or send it again.",
  needs_key: "Add your Claude or OpenAI API key to start building.",
  bad_key: "That API key wasn't accepted. Check it and try again.",
  bad_model: "That model isn't available for your key. Clear the model field to use the default.",
  rate_limited: "Your API key hit its rate limit. Wait a moment and try again.",
  refused: "The model declined to build that. Try describing it differently.",
  network: "Couldn't reach the model. Check your connection and try again.",
  openai_rejected: "OpenAI didn't accept the request. Check your key, and that the account has credit, then try again.",
};

function failureMessage(err) {
  return FAILURE_MESSAGES[err.message] ||
    "Something went wrong while talking to the Builder. Please try again.";
}

// ----- Turning a reply into scene content -----------------------------------

// Claude replies with a brick list, one brick per line in basic blocks:
//   x y z w h d #rrggbb
// where x y z is the brick's lowest corner and w h d its size. The page turns
// that into A-Frame boxes. Returns { markup, bricks } (bricks is the cleaned
// list, kept for revisions), or falls back to reading A-Frame markup if the
// reply is HTML after all.
const BRICK_LINE = /^\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?|[a-zA-Z]+)\s*$/;
const MAX_BRICKS = 1500;

function readReply(reply) {
  const bricks = [];
  for (const line of reply.split("\n")) {
    const m = line.match(BRICK_LINE);
    if (!m) {
      continue;
    }
    const [x, y, z] = [m[1], m[2], m[3]].map((v) => Math.round(Number(v)));
    const [w, h, d] = [m[4], m[5], m[6]].map((v) => Math.max(1, Math.round(Number(v))));
    bricks.push({ x, y, z, w, h, d, color: m[7].toLowerCase() });
    if (bricks.length >= MAX_BRICKS) {
      break;
    }
  }
  if (!bricks.length) {
    return { markup: /<a-/i.test(reply) ? extractMarkup(reply) : "", bricks: null };
  }
  const markup = bricks.map(brickMarkup).join("\n");
  const list = bricks.map((b) => `${b.x} ${b.y} ${b.z} ${b.w} ${b.h} ${b.d} ${b.color}`).join("\n");
  return { markup, bricks: list };
}

function brickMarkup({ x, y, z, w, h, d, color }) {
  const centre = (corner, size) => +((corner + size / 2) * UNIT).toFixed(4);
  const metres = (size) => +(size * UNIT).toFixed(4);
  return `<a-box position="${centre(x, w)} ${centre(y, h)} ${centre(z, d)}" ` +
    `width="${metres(w)}" height="${metres(h)}" depth="${metres(d)}" color="${color}"></a-box>`;
}

// Returns the inner A-Frame markup of a reply (without the <a-scene> wrapper),
// cleaned of anything that should not be added to the scene.
function extractMarkup(reply) {
  const sceneMatch = reply.match(/<a-scene[^>]*>([\s\S]*?)<\/a-scene>/i);
  const container = document.createElement("div");
  container.innerHTML = sceneMatch ? sceneMatch[1] : reply;
  container.querySelectorAll(STRIPPED_TAGS).forEach((el) => el.remove());
  [...container.children].forEach((el) => snapToBlocks(el, [1, 1, 1], false));
  return container.innerHTML.trim();
}

const toVec = (text, fallback) => {
  const parts = String(text || "").trim().split(/\s+/).map(Number);
  return parts.length === 3 && parts.every(Number.isFinite) ? parts : fallback;
};
const roundTo = (value, step) => +(Math.round(value / step) * step).toFixed(4);

function isBox(el) {
  const tag = el.tagName.toLowerCase();
  const geometry = el.getAttribute("geometry") || "";
  return tag === "a-box" || /primitive:\s*box/.test(geometry);
}

function boxSize(el) {
  const geometry = el.getAttribute("geometry");
  if (geometry) {
    const read = (key) => {
      const m = geometry.match(new RegExp(key + ":\\s*([\\d.]+)"));
      return m ? Number(m[1]) : 1;
    };
    return [read("width"), read("height"), read("depth")];
  }
  return ["width", "height", "depth"].map((key) => {
    const v = Number(el.getAttribute(key));
    return Number.isFinite(v) && el.hasAttribute(key) ? v : 1;
  });
}

function setBoxSize(el, [w, h, d]) {
  if (el.hasAttribute("geometry")) {
    el.setAttribute("geometry", `primitive: box; width: ${w}; height: ${h}; depth: ${d}`);
  } else {
    el.setAttribute("width", w);
    el.setAttribute("height", h);
    el.setAttribute("depth", d);
  }
}

// Folds any scale attributes into positions and box sizes (so a scaled-down
// group cannot make smaller bricks), then snaps boxes to the block grid.
// Subtrees with free rotations are scaled but not snapped.
function snapToBlocks(el, parentScale, rotated) {
  const rotation = toVec(el.getAttribute("rotation"), [0, 0, 0]);
  const isRotated = rotated || rotation.some((deg) => Math.abs(deg % 90) > 0.01);
  const ownScale = toVec(el.getAttribute("scale"), [1, 1, 1]);

  if (el.hasAttribute("position")) {
    let position = toVec(el.getAttribute("position"), [0, 0, 0]).map((v, i) => v * parentScale[i]);
    if (!isRotated && isBox(el)) {
      position = position.map((v) => roundTo(v, UNIT / 2));
    }
    el.setAttribute("position", position.map((v) => +v.toFixed(4)).join(" "));
  }

  // Axis-aligned scaling only folds cleanly without rotations; otherwise leave it.
  if (isRotated && el.hasAttribute("scale")) {
    if (parentScale.some((v) => v !== 1)) {
      el.setAttribute("scale", ownScale.map((v, i) => v * parentScale[i]).join(" "));
    }
    return;
  }
  const scale = ownScale.map((v, i) => v * parentScale[i]);
  el.removeAttribute("scale");

  if (isBox(el)) {
    const size = boxSize(el).map((v, i) => Math.abs(v * scale[i]));
    setBoxSize(el, isRotated ? size : size.map((v) => Math.max(UNIT, roundTo(v, UNIT))));
  } else if (!el.children.length && scale.some((v) => v !== 1)) {
    el.setAttribute("scale", scale.join(" ")); // a non-box shape keeps its size
  }
  [...el.children].forEach((child) => snapToBlocks(child, scale, isRotated));
}

function makeWrapper(markup) {
  const wrapper = document.createElement("a-entity");
  wrapper.classList.add("assembly-content-wrapper");
  wrapper.setAttribute("visible", "false"); // shown once placed, then blocks drop in
  wrapper.innerHTML = markup;
  return wrapper;
}

// Floating prompt text, shown only while a build is selected.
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

// Waits for the build's blocks to exist, then (unless the prompt asked for a
// specific position) moves them so the bottom sits on the ground and the build
// is centred on its origin. Calls done(localBox) with the build's extent relative
// to its origin, or done(null) if it never produced any geometry.
function fitBuild(build, snapToGround, done, attemptsLeft = 20) {
  const wrapper = build.wrapper;
  if (!wrapper.hasLoaded) {
    wrapper.addEventListener("loaded", () => fitBuild(build, snapToGround, done, attemptsLeft), { once: true });
    return;
  }

  const root = build.el.object3D;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrapper.object3D);

  if (box.isEmpty() || !isFinite(box.min.y)) {
    if (attemptsLeft > 0) {
      setTimeout(() => fitBuild(build, snapToGround, done, attemptsLeft - 1), 50);
    } else {
      done(null);
    }
    return;
  }

  // Box3 is in world space; the build root has no rotation or scale.
  const rootPos = new THREE.Vector3();
  root.getWorldPosition(rootPos);
  box.min.sub(rootPos);
  box.max.sub(rootPos);

  if (snapToGround) {
    const shift = new THREE.Vector3(
      -(box.min.x + box.max.x) / 2,
      -box.min.y,
      -(box.min.z + box.max.z) / 2
    );
    wrapper.object3D.position.add(shift);
    box.min.add(shift);
    box.max.add(shift);
  }

  build.label.setAttribute("position", `0 ${box.max.y + 0.15} 0`);
  const halfSpan = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2;
  build.ring.setAttribute("radius-inner", halfSpan + 0.06);
  build.ring.setAttribute("radius-outer", halfSpan + 0.09);
  build.fitted = true;
  build.height = box.max.y;
  done({ minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, height: box.max.y });
}

// ----- Falling blocks -------------------------------------------------------------

// The outermost elements under `wrapper` that draw something (a block, or a
// group of blocks the model nested together).
function blocksOf(wrapper) {
  const drawn = [...wrapper.querySelectorAll("*")].filter((el) => el.getObject3D && el.getObject3D("mesh"));
  return drawn.filter((el) => !drawn.some((other) => other !== el && other.contains(el)));
}

// Multiset of the element markup in `markup`, used to spot unchanged blocks.
function markupKeys(markup) {
  const div = document.createElement("div");
  div.innerHTML = markup;
  const keys = new Map();
  for (const el of div.querySelectorAll("*")) {
    keys.set(el.outerHTML, (keys.get(el.outerHTML) || 0) + 1);
  }
  return keys;
}

// Shows the build and drops its blocks in from the sky, lowest first, each with a
// snap as it lands. Blocks whose markup is in `keepKeys` (unchanged by a revision)
// appear in place without falling.
function dropBlocks(build, keepKeys, done) {
  const wrapper = build.wrapper;
  const parsed = document.createElement("div");
  parsed.innerHTML = build.code;
  const parsedAll = [...parsed.querySelectorAll("*")];
  const wrapperAll = [...wrapper.querySelectorAll("*")];
  const keep = new Map(keepKeys || []);

  const falling = [];
  for (const el of blocksOf(wrapper)) {
    const twin = parsedAll[wrapperAll.indexOf(el)];
    const key = twin ? twin.outerHTML : null;
    if (key && keep.get(key) > 0) {
      keep.set(key, keep.get(key) - 1);
      continue;
    }
    const obj = el.object3D;
    const parentScale = new THREE.Vector3();
    obj.parent.getWorldScale(parentScale);
    falling.push({
      obj,
      finalY: obj.position.y,
      lift: DROP_HEIGHT / (parentScale.y || 1),
      bottom: new THREE.Box3().setFromObject(obj).min.y,
      x: obj.position.x,
      landed: false,
    });
  }

  falling.sort((a, b) => a.bottom - b.bottom || a.x - b.x);
  falling.forEach((b) => {
    b.obj.visible = false;
    b.obj.position.y = b.finalY + b.lift;
  });
  wrapper.object3D.visible = true;

  if (!falling.length) {
    done();
    return;
  }

  startSummoning();
  const count = falling.length;
  const interval = Math.min(MAX_DROP_GAP_MS, DROP_WINDOW_MS / count);
  const fallMs = Math.max(260, 400 - count * 1.5); // big builds rain down faster
  const start = performance.now();

  function step(now) {
    const elapsed = now - start;
    let remaining = 0;
    falling.forEach((b, i) => {
      if (b.landed) {
        return;
      }
      remaining++;
      const t = elapsed - i * interval;
      if (t < 0) {
        return;
      }
      b.obj.visible = true;
      const p = Math.min(1, t / fallMs);
      b.obj.position.y = b.finalY + b.lift * (1 - p * p); // accelerating fall
      if (p >= 1) {
        b.landed = true;
        playSnap();
      }
    });
    if (remaining) {
      requestAnimationFrame(step);
    } else {
      stopSummoning();
      done();
    }
  }
  requestAnimationFrame(step);
}

// ----- Builds ---------------------------------------------------------------

function createBuild(prompt, markup, spot, bricks) {
  const el = document.createElement("a-entity");
  el.setAttribute("movable-group", "");
  el.classList.add("generated-assembly");
  el.setAttribute("position", `${spot.x} ${groundY()} ${spot.z}`);

  const build = {
    el,
    wrapper: makeWrapper(markup),
    label: makeLabel(prompt),
    ring: makeSelectionRing(),
    prompt,
    code: markup,
    bricks, // the brick list Claude wrote (null for an HTML reply)
    iteration: iteration++,
    liked: false,
    fitted: false,
    height: 0,
  };

  el.appendChild(build.wrapper);
  el.appendChild(build.label);
  el.appendChild(build.ring);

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
  return build;
}

function replaceBuildContent(build, prompt, markup, bricks) {
  build.el.removeChild(build.wrapper);
  build.wrapper = makeWrapper(markup);
  build.el.insertBefore(build.wrapper, build.label);
  build.prompt = prompt;
  build.code = markup;
  build.bricks = bricks;
  build.iteration = iteration++;
  build.liked = false;
  build.fitted = false;
  build.label.setAttribute("text", "value", prompt);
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

function fail(err, label, button) {
  console.error(label, err);
  playError();
  showError(failureMessage(err));
  if (["needs_key", "bad_key", "bad_model", "openai_rejected"].includes(err.message)) {
    openKeyPanel(failureMessage(err));
  }
  stopSummoning();
  setBuilderMood(false);
  sendBuilderHome();
  setBusy(false, button);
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
  setBuilderMood(true);

  // Fly to where the next build will probably go while Claude works on it.
  let spot = findSpot(GUESS_FOOTPRINT, null);
  flyBuilderOver(spot.x, spot.z);

  let markup;
  let bricks;
  let reply;
  try {
    reply = await requestBuild({ user_prompt: prompt, revise_bool: false });
    ({ markup, bricks } = readReply(reply));
    if (!markup) {
      throw new Error("empty");
    }
  } catch (err) {
    fail(err, "Build failed", sendBtn);
    return;
  }

  const build = createBuild(prompt, markup, spot, bricks);
  fitBuild(build, !EXPLICIT_PLACEMENT.test(prompt), (footprint) => {
    if (!footprint) {
      build.el.parentNode.removeChild(build.el);
      builds.splice(builds.indexOf(build), 1);
      fail(new Error("empty"), "Build had no blocks", sendBtn);
      return;
    }

    // Now that the real size is known, make sure it doesn't overlap anything.
    spot = findSpot(footprint, build, spot);
    // Through the attribute: the build entity may finish loading after its
    // blocks, and would then re-apply a stale position attribute.
    build.el.setAttribute("position", { x: spot.x, y: groundY(), z: spot.z });
    flyBuilderOver(spot.x, spot.z, build.height);

    playSwoosh();
    saveData(prompt, reply, build.iteration);
    promptInput.value = "";
    select(null);

    dropBlocks(build, null, () => {
      setBuilderMood(false);
      sendBuilderHome();
      setBusy(false, sendBtn);
    });
  });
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
  setBuilderMood(true);
  const pos = build.el.object3D.position;
  flyBuilderOver(pos.x, pos.z, build.height);
  const previousPrompt = build.prompt;
  const previousKeys = markupKeys(build.code);

  let markup;
  let bricks;
  let reply;
  try {
    reply = await requestBuild({
      user_prompt: newPrompt,
      revise_bool: true,
      previous_prompt: build.bricks || build.code,
    });
    ({ markup, bricks } = readReply(reply));
    if (!markup) {
      throw new Error("empty");
    }
  } catch (err) {
    fail(err, "Revision failed", reviseBtn);
    return;
  }

  if (!builds.includes(build)) {
    fail(new Error("removed"), "Build was removed during revision", reviseBtn);
    return;
  }

  replaceBuildContent(build, newPrompt, markup, bricks);
  fitBuild(build, !EXPLICIT_PLACEMENT.test(newPrompt), (footprint) => {
    if (!footprint) {
      fail(new Error("empty"), "Revision had no blocks", reviseBtn);
      return;
    }
    flyBuilderOver(build.el.object3D.position.x, build.el.object3D.position.z, build.height);
    playSwoosh();
    saveData(previousPrompt, reply, build.iteration, false, true, newPrompt);
    if (selected === build) {
      select(build);
    }
    refreshLikeButton();

    // Only the blocks the revision changed fall in again.
    dropBlocks(build, previousKeys, () => {
      setBuilderMood(false);
      sendBuilderHome();
      setBusy(false, reviseBtn);
    });
  });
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

// Starting state: empty prompt, nothing selected, Builder waiting at home.
promptForm.reset();
refreshLikeButton();

