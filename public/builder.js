// The Builder: the blue cube with a simple face.
//   state "waiting"  -> eyes open, smiling, turns to look at the camera, blinks now and then
//   state "thinking" -> eyes closed, frowning, looks up and away while it builds
// Usage: <a-box builder-face="state: waiting" ...>; switch with
//   el.setAttribute("builder-face", "state", "thinking")
(function () {
  const THREE = AFRAME.THREE;
  const FEATURE_COLOR = "#14213d";

  function part(tag, attrs) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    el.setAttribute("material", `shader: flat; color: ${FEATURE_COLOR}; side: double`);
    return el;
  }

  AFRAME.registerComponent("builder-face", {
    schema: {
      state: { default: "waiting", oneOf: ["waiting", "thinking"] },
    },

    init: function () {
      const size = parseFloat(this.el.getAttribute("depth")) || 0.3;
      const s = size / 0.3; // features are designed for a 0.3 cube
      const z = size / 2 + 0.002;

      this.face = document.createElement("a-entity");
      this.face.setAttribute("scale", `${s} ${s} 1`);

      this.openEyes = [-1, 1].map((side) =>
        part("a-circle", { radius: 0.03, segments: 24, position: `${side * 0.065} 0.045 ${z}` })
      );
      this.closedEyes = [-1, 1].map((side) =>
        part("a-plane", { width: 0.065, height: 0.013, position: `${side * 0.065} 0.04 ${z}` })
      );
      // Arcs of a ring: the lower half reads as a smile, the upper half as a frown.
      this.smile = part("a-ring", {
        "radius-inner": 0.05, "radius-outer": 0.064,
        "theta-start": 200, "theta-length": 140, "segments-theta": 24,
        position: `0 0.0 ${z}`,
      });
      this.frown = part("a-ring", {
        "radius-inner": 0.05, "radius-outer": 0.064,
        "theta-start": 20, "theta-length": 140, "segments-theta": 24,
        position: `0 -0.1 ${z}`,
      });

      [...this.openEyes, ...this.closedEyes, this.smile, this.frown].forEach((p) =>
        this.face.appendChild(p)
      );
      this.el.appendChild(this.face);

      this.lookHelper = new THREE.Object3D();
      this.cameraPos = new THREE.Vector3();
      this.targetQuat = new THREE.Quaternion();
      this.thinkOffset = new THREE.Quaternion();
      this.thinkEuler = new THREE.Euler();
      this.blinkUntil = 0;
      this.nextBlink = 2000;
    },

    update: function () {
      this.applyExpression(this.data.state === "thinking", false);
    },

    applyExpression: function (thinking, blinking) {
      const eyesClosed = thinking || blinking;
      this.openEyes.forEach((e) => e.setAttribute("visible", !eyesClosed));
      this.closedEyes.forEach((e) => e.setAttribute("visible", eyesClosed));
      this.smile.setAttribute("visible", !thinking);
      this.frown.setAttribute("visible", thinking);
    },

    tick: function (time, dt) {
      const camera = this.el.sceneEl.camera;
      if (!camera || !dt) {
        return;
      }
      const thinking = this.data.state === "thinking";
      const obj = this.el.object3D;

      // Face the camera (an Object3D's lookAt points its +z side, where the face is).
      camera.getWorldPosition(this.cameraPos);
      obj.getWorldPosition(this.lookHelper.position);
      this.lookHelper.lookAt(this.cameraPos);
      this.targetQuat.copy(this.lookHelper.quaternion);

      if (thinking) {
        // Gaze up and to the side, drifting slowly, like it is pondering.
        const t = time / 1000;
        this.thinkEuler.set(-0.35, 0.45 + 0.15 * Math.sin(t * 1.7), 0.08 * Math.sin(t * 2.3));
        this.thinkOffset.setFromEuler(this.thinkEuler);
        this.targetQuat.multiply(this.thinkOffset);
      }

      obj.quaternion.slerp(this.targetQuat, 1 - Math.exp(-dt / 160));

      // Occasional blink while waiting.
      if (!thinking) {
        if (time > this.nextBlink) {
          this.blinkUntil = time + 130;
          this.nextBlink = time + 2500 + Math.random() * 3000;
          this.applyExpression(false, true);
        } else if (this.blinkUntil && time > this.blinkUntil) {
          this.blinkUntil = 0;
          this.applyExpression(false, false);
        }
      }
    },
  });
})();
