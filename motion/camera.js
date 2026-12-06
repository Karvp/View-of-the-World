// A6 camera games: opens the front camera for hand tracking.
// Loaded on demand by app.js (never on normal page load). Classic script:
// everything is attached to window.VotwMotion.
//
// Privacy: the stream is only shown in the on-screen preview and read by the
// on-device hand tracker. Nothing is recorded, stored or uploaded.
(() => {
  "use strict";
  const M = (window.VotwMotion ||= {});

  // Error codes app.js turns into adult-facing messages.
  function cameraError(error) {
    const name = error?.name || "";
    const code = name === "NotAllowedError" || name === "SecurityError"
      ? "denied"
      : (name === "NotFoundError" || name === "OverconstrainedError" || name === "NotReadableError" ? "no-camera" : "failed");
    return Object.assign(new Error(`camera: ${name || error?.message || "failed"}`), { code });
  }

  /**
   * Starts the front camera in the given <video>.
   * Returns { stop(), isReady(), aspect() }.
   */
  M.openCamera = async function openCamera(video) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error("camera: unsupported"), { code: "unsupported" });
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30, max: 30 }
        }
      });
    } catch (error) {
      throw cameraError(error);
    }

    // iOS Safari only plays inline, muted video without a user gesture.
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.srcObject = stream;
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      stream.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
    };
    try {
      await video.play();
    } catch (error) {
      stop();
      throw cameraError(error);
    }

    return {
      stop,
      isReady: () => !stopped && video.readyState >= 2 && video.videoWidth > 0,
      aspect: () => (video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 4 / 3)
    };
  };
})();
