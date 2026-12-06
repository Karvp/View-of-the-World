// A6 camera games: on-device hand tracking with MediaPipe Hand Landmarker.
// The MediaPipe files are self-hosted in assets/vendor/mediapipe/ (see
// VENDOR.md there); nothing is loaded from other sites. Loaded on demand by
// app.js. Classic script: attaches to window.VotwMotion.
(() => {
  "use strict";
  const M = (window.VotwMotion ||= {});

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector(`script[data-motion-src="${src}"]`)) { resolve(); return; }
      const script = document.createElement("script");
      script.src = src;
      script.dataset.motionSrc = src;
      script.addEventListener("load", () => resolve(), { once: true });
      script.addEventListener("error", () => reject(Object.assign(new Error(`load ${src}`), { code: "model" })), { once: true });
      document.head.appendChild(script);
    });
  }

  async function createLandmarker(Vision, fileset, modelPath, delegate) {
    return Vision.HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: modelPath, delegate },
      runningMode: "VIDEO",
      numHands: 2,
      // Forgiving: children's hands are small, often partly out of frame.
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5
    });
  }

  /**
   * paths: { bundle, wasm, model }
   * Returns { delegate, detect(video, timeMs) -> hands, close() }.
   * Each hand: { points: [{ x, y }] } with 21 landmarks, normalised 0..1 and
   * mirrored (x = 0 is the child's left as seen in the mirrored preview).
   */
  M.createHandTracker = async function createHandTracker(paths) {
    try {
      await loadScript(paths.bundle);
      const Vision = window.Vision;
      if (!Vision?.HandLandmarker) throw new Error("MediaPipe bundle missing");
      const fileset = await Vision.FilesetResolver.forVisionTasks(paths.wasm);
      let delegate = "GPU";
      let landmarker;
      try {
        landmarker = await createLandmarker(Vision, fileset, paths.model, "GPU");
      } catch {
        // No usable WebGL (old phones, some headless browsers): CPU is slower
        // but works everywhere.
        delegate = "CPU";
        landmarker = await createLandmarker(Vision, fileset, paths.model, "CPU");
      }
      let lastTime = 0;
      return {
        delegate,
        detect(video, timeMs) {
          // MediaPipe requires strictly increasing timestamps.
          const time = Math.max(timeMs, lastTime + 1);
          lastTime = time;
          const result = landmarker.detectForVideo(video, time);
          return (result?.landmarks || []).map((points) => ({
            points: points.map((point) => ({ x: 1 - point.x, y: point.y }))
          }));
        },
        close() {
          try { landmarker.close(); } catch { /* already closed */ }
        }
      };
    } catch (error) {
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), { code: error?.code || "model" });
    }
  };
})();
