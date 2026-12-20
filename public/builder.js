// The Builder: the blue cube with a face on every side.
// Its four sides alternate between two fixed expressions:
//   front (+z) and back (-z): happy, eyes open and smiling   -> shown while waiting
//   left (-x) and right (+x): thinking, eyes closed, frowning -> shown while building
// The expressions never change. To switch, the cube turns a quarter turn
// counterclockwise (seen from above), which always brings the other expression
// to the front. It keeps its current face turned toward the camera.
//
// Usage: <a-box builder-face="state: waiting" ...>, then
//   el.setAttribute("builder-face", "state", "thinking")
(function () {
  const THREE = AFRAME.THREE;
  const FEATURE_COLOR = "#14213d";
  const QUARTER = Math.PI / 2;

  function part(tag, attrs) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    el.setAttribute("material", `shader: flat; color: ${FEATURE_COLOR}; side: double`);
    return el;
  }

  // Builds one expression on the cube's +z side, then turns it to `yawDeg`.
  function makeFace(z, scale, yawDeg, thinking) {
    const face = document.createElement("a-entity");
    face.setAttribute("rotation", `0 ${yawDeg} 0`);
    face.setAttribute("scale", `${scale} ${scale} 1`);

    [-1, 1].forEach((side) => {
      face.appendChild(
        thinking
          ? part("a-plane", { width: 0.065, height: 0.013, position: `${side * 0.065} 0.04 ${z}` })
          : part("a-circle", { radius: 0.03, segments: 24, position: `${side * 0.065} 0.045 ${z}` })
      );
    });

    // Half of a ring: the lower half reads as a smile, the upper half as a frown.
    face.appendChild(
      part("a-ring", {
        "radius-inner": 0.05,
        "radius-outer": 0.064,
        "theta-start": thinking ? 20 : 200,
        "theta-length": 140,
        "segments-theta": 24,
        position: `0 ${thinking ? -0.1 : 0} ${z}`,
      })
    );
    return face;
  }

  AFRAME.registerComponent("builder-face", {
    schema: {
      state: { default: "waiting", oneOf: ["waiting", "thinking"] },
      // Degrees to tilt the front face up toward the sky (used while summoning).
      gaze: { default: 0 },
    },

    init: function () {
      const size = parseFloat(this.el.getAttribute("depth")) || 0.3;
      const scale = size / 0.3; // features are designed for a 0.3 cube
      const z = size / 2 + 0.002;

      // A group rotated by yaw puts its +z features on side (sin yaw, 0, cos yaw).
      this.el.appendChild(makeFace(z, scale, 0, false)); // front: happy
      this.el.appendChild(makeFace(z, scale, -90, true)); // left: thinking
      this.el.appendChild(makeFace(z, scale, 180, false)); // back: happy
      this.el.appendChild(makeFace(z, scale, 90, true)); // right: thinking

      this.turn = 0; // quarter turns shown so far (animated)
      this.targetTurn = 0; // even = happy face forward, odd = thinking face forward
      this.lookHelper = new THREE.Object3D();
      this.cameraPos = new THREE.Vector3();
      this.lookQuat = new THREE.Quaternion();
      this.turnQuat = new THREE.Quaternion();
      this.gazeQuat = new THREE.Quaternion();
      this.right = new THREE.Vector3(1, 0, 0);
      this.gazeNow = 0; // degrees, eased toward data.gaze
      this.up = new THREE.Vector3(0, 1, 0);
      this.lookReady = false;
    },

    update: function () {
      const wantThinking = this.data.state === "thinking";
      const showingThinking = this.targetTurn % 2 === 1;
      if (wantThinking !== showingThinking) {
        this.targetTurn += 1; // always one more quarter turn counterclockwise
      }
    },

    tick: function (time, dt) {
      const camera = this.el.sceneEl.camera;
      if (!camera || !dt) {
        return;
      }
      const obj = this.el.object3D;

      // Smoothly keep facing the camera (lookAt points an Object3D's +z side at it).
      camera.getWorldPosition(this.cameraPos);
      obj.getWorldPosition(this.lookHelper.position);
      this.lookHelper.lookAt(this.cameraPos);
      if (this.lookReady) {
        this.lookQuat.slerp(this.lookHelper.quaternion, 1 - Math.exp(-dt / 160));
      } else {
        this.lookQuat.copy(this.lookHelper.quaternion);
        this.lookReady = true;
      }

      // Ease the quarter turns. Applied as an explicit angle (not a slerp) so the
      // cube always spins the same way, even past half a turn.
      this.turn += (this.targetTurn - this.turn) * (1 - Math.exp(-dt / 140));
      if (Math.abs(this.targetTurn - this.turn) < 0.001) {
        this.turn = this.targetTurn;
      }
      // Positive yaw is counterclockwise seen from above. Turning by +90 degrees
      // brings the -x side to the front.
      this.turnQuat.setFromAxisAngle(this.up, this.turn * QUARTER);

      // Tilt whichever face is in front up toward the sky. Rotating about the
      // look frame's x axis by a negative angle lifts its +z side.
      this.gazeNow += (this.data.gaze - this.gazeNow) * (1 - Math.exp(-dt / 220));
      this.gazeQuat.setFromAxisAngle(this.right, -this.gazeNow * Math.PI / 180);

      obj.quaternion.copy(this.lookQuat).multiply(this.gazeQuat).multiply(this.turnQuat);
    },
  });

  // Moves an entity smoothly toward `target` (used to fly the Builder around).
  AFRAME.registerComponent("glide", {
    schema: {
      target: { type: "vec3" },
      smoothing: { default: 450 }, // ms time constant
    },

    init: function () {
      this.goal = new THREE.Vector3();
    },

    tick: function (time, dt) {
      if (!dt) {
        return;
      }
      const t = this.data.target;
      this.goal.set(t.x, t.y, t.z);
      const pos = this.el.object3D.position;
      if (pos.distanceToSquared(this.goal) < 1e-8) {
        return;
      }
      pos.lerp(this.goal, 1 - Math.exp(-dt / this.data.smoothing));
    },
  });
})();
