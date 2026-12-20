// Fly mode for the camera. Press F to take off or land.
//
// Walking (the default) uses A-Frame's wasd-controls, which keep you on the
// ground plane. In fly mode WASD / arrow keys move you wherever you are looking,
// Space or E climbs and Q or C sinks. Landing glides you back to normal eye
// height. Keys are ignored while you are typing in a text field.
AFRAME.registerComponent("fly-mode", {
  schema: {
    toggleKey: { default: "KeyF" },
    climbSpeed: { default: 1.6 }, // metres per second
    groundEyeHeight: { default: 0 }, // camera y when walking
    minHeight: { default: -0.4 }, // never below the ground (at -0.5)
    maxHeight: { default: 12 },
    flyAcceleration: { default: 130 }, // wasd-controls default is 65
  },

  init() {
    this.flying = false;
    this.landing = false;
    this.held = new Set();
    this.badge = this.makeBadge();

    this.onKeyDown = (evt) => {
      if (isTyping(evt)) {
        return;
      }
      if (evt.code === this.data.toggleKey && !evt.repeat) {
        this.setFlying(!this.flying);
        return;
      }
      if (this.flying && CLIMB_KEYS.has(evt.code)) {
        evt.preventDefault(); // Space would otherwise scroll or press buttons
        this.held.add(evt.code);
      }
    };
    this.onKeyUp = (evt) => this.held.delete(evt.code);
    this.onBlur = () => this.held.clear();

    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
  },

  remove() {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.badge.remove();
  },

  setFlying(on) {
    this.flying = on;
    this.landing = !on;
    this.held.clear();
    const wasd = this.el.components["wasd-controls"];
    if (wasd) {
      this.el.setAttribute("wasd-controls", {
        fly: on,
        acceleration: on ? this.data.flyAcceleration : 65,
      });
    }
    this.badge.classList.toggle("fly-badge--on", on);
    this.badge.textContent = on
      ? "Flying · Space/E up · Q/C down · F to land"
      : "Press F to fly";
  },

  tick(time, dt) {
    if (!dt) {
      return;
    }
    const pos = this.el.object3D.position;
    const step = (this.data.climbSpeed * Math.min(dt, 100)) / 1000;

    if (this.flying) {
      let climb = 0;
      if (this.held.has("Space") || this.held.has("KeyE")) climb += 1;
      if (this.held.has("KeyQ") || this.held.has("KeyC")) climb -= 1;
      pos.y += climb * step;
    } else if (this.landing) {
      // Ease back down (or up) to walking height.
      const target = this.data.groundEyeHeight;
      pos.y += (target - pos.y) * (1 - Math.exp(-dt / 250));
      if (Math.abs(pos.y - target) < 0.005) {
        pos.y = target;
        this.landing = false;
      }
    }
    pos.y = Math.min(this.data.maxHeight, Math.max(this.data.minHeight, pos.y));
  },

  makeBadge() {
    const badge = document.createElement("div");
    badge.className = "fly-badge";
    badge.textContent = "Press F to fly";
    document.body.appendChild(badge);
    return badge;
  },
});

const CLIMB_KEYS = new Set(["Space", "KeyE", "KeyQ", "KeyC"]);

function isTyping(evt) {
  const el = evt.target;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}
