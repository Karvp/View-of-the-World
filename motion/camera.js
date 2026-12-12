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

  function cancelled() {
    return Object.assign(new Error("camera: cancelled"), { code: "cancelled" });
  }

  /**
   * Starts the front camera in the given <video>.
   * Returns { stop(), isReady(), aspect() }.
   * signal (AbortSignal): aborting turns the camera off at once, also while
   * it is still opening or while video.play() is pending; openCamera then
   * rejects with code "cancelled".
   * onStreamStart fires when the track is attached, even if play() is pending.
   * The video is only cleared if it still shows this call's stream, so an
   * older call can never blank a newer one's preview (quick pause/resume).
   */
  M.openCamera = async function openCamera(video, { signal, onStreamStart } = {}) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw Object.assign(new Error("camera: unsupported"), { code: "unsupported" });
    }
    if (signal?.aborted) throw cancelled();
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

    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      signal?.removeEventListener("abort", stop);
      stream.getTracks().forEach((track) => track.stop());
      if (video.srcObject === stream) video.srcObject = null;
    };
    // Stopped while getUserMedia was pending: never show this stream.
    if (signal?.aborted) {
      stop();
      throw cancelled();
    }
    signal?.addEventListener("abort", stop, { once: true });

    // iOS Safari only plays inline, muted video without a user gesture.
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("playsinline", "");
    video.srcObject = stream;
    try {
      // MediaStream is live before video.play() resolves.
      onStreamStart?.();
      await video.play();
    } catch (error) {
      stop();
      throw stopped && signal?.aborted ? cancelled() : cameraError(error);
    }
    if (stopped) throw cancelled();

    return {
      stop,
      isReady: () => !stopped && video.srcObject === stream && video.readyState >= 2 && video.videoWidth > 0,
      aspect: () => (video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 4 / 3)
    };
  };
})();
