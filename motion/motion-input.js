// A6 camera games: camera + hand tracker loop, smoothing and small geometry
// helpers used by the games in app.js. Loaded on demand after camera.js and
// hand-tracker.js. Classic script: attaches to window.VotwMotion.
(() => {
  "use strict";
  const M = (window.VotwMotion ||= {});

  // MediaPipe hand landmark indices.
  const PALM = [0, 5, 9, 13, 17];
  const FINGERTIPS = [4, 8, 12, 16, 20];
  const INDEX_TIP = 8;

  // Weight of the newest frame. Lower = steadier but slower to follow.
  const SMOOTHING = 0.6;
  // Frame budget: when detection gets slow, drop to the low rate.
  const SLOW_DETECT_MS = 45;
  const FAST_DETECT_MS = 25;
  const LOW_FPS = 10;

  let trackerPromise = null;

  // One tracker for the whole page: the model loads once, later rounds and
  // games start the camera only.
  function getTracker(paths) {
    if (!trackerPromise) {
      trackerPromise = M.createHandTracker(paths).catch((error) => {
        trackerPromise = null;
        throw error;
      });
    }
    return trackerPromise;
  }

  function average(points) {
    const total = points.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y }), { x: 0, y: 0 });
    return { x: total.x / points.length, y: total.y / points.length };
  }

  M.palmCenter = (hand) => average(PALM.map((index) => hand.points[index]).filter(Boolean));
  M.indexTip = (hand) => hand.points[INDEX_TIP] || M.palmCenter(hand);
  // Points that can pop a bubble: palm centre and the five fingertips.
  M.handPointers = (hand) => [M.palmCenter(hand), ...FINGERTIPS.map((index) => hand.points[index]).filter(Boolean)];

  /**
   * Maps a normalised camera point to pixels inside a box that shows the
   * video with object-fit: cover (the video is cropped, not stretched).
   */
  M.mapToBox = function mapToBox(point, boxWidth, boxHeight, videoAspect) {
    const boxAspect = boxWidth / boxHeight;
    let width = boxWidth;
    let height = boxHeight;
    if (videoAspect > boxAspect) width = boxHeight * videoAspect;
    else height = boxWidth / videoAspect;
    return {
      x: (boxWidth - width) / 2 + point.x * width,
      y: (boxHeight - height) / 2 + point.y * height
    };
  };

  function smoothHands(previous, hands) {
    const used = new Set();
    return hands.map((hand) => {
      const center = M.palmCenter(hand);
      let best = -1;
      let bestDistance = 0.2;
      previous.forEach((old, index) => {
        if (used.has(index)) return;
        const oldCenter = M.palmCenter(old);
        const distance = Math.hypot(oldCenter.x - center.x, oldCenter.y - center.y);
        if (distance < bestDistance) { best = index; bestDistance = distance; }
      });
      if (best < 0) return hand;
      used.add(best);
      const old = previous[best];
      return {
        points: hand.points.map((point, index) => {
          const before = old.points[index];
          if (!before) return point;
          return {
            x: before.x + (point.x - before.x) * SMOOTHING,
            y: before.y + (point.y - before.y) * SMOOTHING
          };
        })
      };
    });
  }

  /**
   * Starts camera + tracking. Returns a controller straight away:
   *   ready   Promise, resolves when tracking runs; rejects with error.code
   *           "denied" | "no-camera" | "unsupported" | "model" | "failed"
   *   stop()  turns the camera off (safe to call at any time)
   *   stats() { fps, delegate }
   * onHands(hands, { aspect }) is called for every analysed frame.
   * onState(state): "starting", then "camera" (camera on, model still
   * loading; skipped if the model was ready first), then "tracking".
   */
  M.startTracking = function startTracking({ video, paths, fps = 15, onHands, onState }) {
    let stopped = false;
    let camera = null;
    let cameraReported = false;
    let frame = 0;
    let lastRun = 0;
    let interval = 1000 / fps;
    let detectCost = 0;
    let previousHands = [];
    let tracker = null;
    const frameTimes = [];
    // Aborted by stop(): turns the camera off even while it is still opening.
    const opening = new AbortController();

    const controller = {
      stop() {
        if (stopped) return;
        stopped = true;
        if (frame) cancelAnimationFrame(frame);
        opening.abort();
        camera?.stop();
        camera = null;
      },
      stats() {
        const span = frameTimes.length > 1 ? frameTimes.at(-1) - frameTimes[0] : 0;
        return {
          fps: span > 0 ? Math.round(((frameTimes.length - 1) * 1000) / span) : 0,
          delegate: tracker?.delegate || ""
        };
      },
      ready: null
    };

    function tick(now) {
      if (stopped) return;
      frame = requestAnimationFrame(tick);
      if (now - lastRun < interval || !camera?.isReady()) return;
      lastRun = now;
      const started = performance.now();
      let hands;
      try {
        hands = tracker.detect(video, now);
      } catch {
        return;
      }
      detectCost = detectCost * 0.9 + (performance.now() - started) * 0.1;
      if (detectCost > SLOW_DETECT_MS) interval = 1000 / LOW_FPS;
      else if (detectCost < FAST_DETECT_MS) interval = 1000 / fps;
      frameTimes.push(now);
      if (frameTimes.length > 20) frameTimes.shift();
      previousHands = smoothHands(previousHands, hands || []);
      onHands?.(previousHands, { aspect: camera.aspect() });
    }

    controller.ready = (async () => {
      onState?.("starting");
      // Camera and model start together; the model is cached after first use.
      // Each is handled as soon as it is ready, so stop() turns the camera
      // off at once even while the model is still loading, and a failed
      // model load does not keep the camera on.
      const cameraOpened = M.openCamera(video, {
        signal: opening.signal,
        onStreamStart: () => {
          if (!stopped) { cameraReported = true; onState?.("camera"); }
        }
      }).then((openedCamera) => {
        if (stopped) {
          openedCamera.stop();
        } else {
          camera = openedCamera;
          // Also support camera adapters that do not report early startup.
          if (!cameraReported && !tracker) { cameraReported = true; onState?.("camera"); }
        }
        return openedCamera;
      });
      const trackerLoaded = getTracker(paths).then((loadedTracker) => {
        tracker = loadedTracker;
        return loadedTracker;
      });
      try {
        await Promise.all([cameraOpened, trackerLoaded]);
      } catch (error) {
        // Turns the camera off, or (if it is still opening) closes it as soon
        // as it opens.
        controller.stop();
        throw error;
      }
      if (stopped) return controller;
      onState?.("tracking");
      frame = requestAnimationFrame(tick);
      return controller;
    })();
    controller.ready.catch(() => {});
    return controller;
  };

  /**
   * "Hold the hand over a choice" detector.
   *   update(zone, now) -> { zone, progress 0..1, fired }
   * A choice fires after durationMs in the same zone. After firing, the hand
   * has to leave that zone before it can fire again.
   */
  M.createDwell = function createDwell(durationMs) {
    let zone = null;
    let since = 0;
    let lockedZone = null;
    return {
      update(nextZone, now) {
        if (lockedZone !== null) {
          if (nextZone === lockedZone) return { zone: nextZone, progress: 0, fired: false };
          lockedZone = null;
        }
        if (nextZone !== zone) {
          zone = nextZone;
          since = now;
        }
        if (zone === null) return { zone: null, progress: 0, fired: false };
        const progress = Math.min(1, (now - since) / durationMs);
        if (progress >= 1) {
          lockedZone = zone;
          zone = null;
          return { zone: lockedZone, progress: 1, fired: true };
        }
        return { zone, progress, fired: false };
      },
      reset() {
        zone = null;
        since = 0;
        lockedZone = null;
      }
    };
  };
})();
