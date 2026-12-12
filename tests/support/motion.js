// Fakes for the A6 camera games. motion/camera.js and motion/hand-tracker.js
// are replaced (page.route, with or without the ?v= release version) so
// tests need no camera and no MediaPipe:
//   - the fake camera counts how often it is opened and stopped;
//   - the fake tracker reports window.__hands on every frame.
// motion/motion-input.js (loop, smoothing, dwell) stays real.

const FAKE_CAMERA = `
(() => {
  const M = (window.VotwMotion ||= {});
  M.openCamera = async () => {
    const state = window.__camera;
    if (state.error) throw Object.assign(new Error("fake camera"), { code: state.error });
    state.opens += 1;
    state.active += 1;
    let stopped = false;
    return {
      stop() { if (stopped) return; stopped = true; state.stops += 1; state.active -= 1; },
      isReady: () => !stopped,
      aspect: () => 4 / 3
    };
  };
})();`;

const FAKE_TRACKER = `
(() => {
  const M = (window.VotwMotion ||= {});
  // With slowModel, loading waits for window.__finishModel(ok) — like the
  // real ~23 MB model on a slow device.
  M.createHandTracker = async () => {
    if (window.__slowModel) {
      const ok = await new Promise((resolve) => { window.__finishModel = resolve; });
      if (!ok) throw Object.assign(new Error("fake model"), { code: "model" });
    }
    return {
      delegate: "test",
      detect: () => window.__hands || [],
      close() {}
    };
  };
})();`;

// realCamera: keep the real motion/camera.js and fake the device instead.
// navigator.mediaDevices.getUserMedia returns canvas streams, and the test
// decides when getUserMedia and video.play() finish:
//   window.__device.holdOpen / holdPlay = true  -> calls wait
//   window.__device.finishOpen(i) / finishPlay(i) -> call i finishes
//   window.__device.liveStreams() -> streams whose camera is still on
const FAKE_DEVICE = () => {
  const device = { holdOpen: false, holdPlay: false, opens: [], plays: [], streams: [] };
  window.__device = device;
  const live = (stream) => stream.getVideoTracks().some((track) => track.readyState === "live");
  device.liveStreams = () => device.streams.filter(live).length;
  device.finishOpen = (index) => { device.opens[index](); };
  device.finishPlay = (index) => { device.plays[index](); };
  function makeStream() {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const context = canvas.getContext("2d");
    const paint = () => { context.fillStyle = "#4a7"; context.fillRect(0, 0, 64, 48); };
    paint();
    setInterval(paint, 100);
    const stream = canvas.captureStream(10);
    device.streams.push(stream);
    return stream;
  }
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: {
    getUserMedia: () => new Promise((resolve) => {
      const open = () => resolve(makeStream());
      if (device.holdOpen) device.opens.push(open);
      else open();
    })
  } });
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function heldPlay() {
    if (!device.holdPlay) return play.call(this);
    return new Promise((resolve, reject) => {
      device.plays.push(() => play.call(this).then(resolve, reject));
    });
  };
};

async function fakeMotion(page, { cameraError = null, slowModel = false, realCamera = false } = {}) {
  // The test routes serve intentionally different JS bytes. Give the page
  // matching SRI pins for just those mocked modules; production hashes remain
  // mandatory for every real script, including motion-input.js.
  const crypto = require("node:crypto");
  const sha256 = (source) => "sha256-" + crypto.createHash("sha256").update(source).digest("base64");
  const testIntegrities = {
    "motion/hand-tracker.js": sha256(FAKE_TRACKER),
    ...(!realCamera && { "motion/camera.js": sha256(FAKE_CAMERA) })
  };
  await page.addInitScript((overrides) => {
    document.addEventListener("DOMContentLoaded", () => {
      const root = document.documentElement;
      const pinned = JSON.parse(root.dataset.motionIntegrities || "{}");
      root.dataset.motionIntegrities = JSON.stringify({ ...pinned, ...overrides });
    }, { once: true });
  }, testIntegrities);
  await page.addInitScript(({ error, slow }) => {
    window.__camera = { opens: 0, stops: 0, active: 0, error };
    window.__hands = [];
    window.__slowModel = slow;
  }, { error: cameraError, slow: slowModel });
  if (realCamera) {
    await page.addInitScript(FAKE_DEVICE);
  } else {
    await page.route(/\/motion\/camera\.js(?:\?|$)/, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_CAMERA }));
  }
  await page.route(/\/motion\/hand-tracker\.js(?:\?|$)/, (route) => route.fulfill({ contentType: "text/javascript", body: FAKE_TRACKER }));
}

/** One hand with all 21 landmarks at (x, y), mirrored camera coordinates 0..1. */
async function setHand(page, x, y) {
  await setHands(page, [[x, y]]);
}

async function setHands(page, positions) {
  await page.evaluate((list) => {
    window.__hands = list.map(([x, y]) => ({ points: Array.from({ length: 21 }, () => ({ x, y })) }));
  }, positions);
}

async function clearHands(page) {
  await page.evaluate(() => { window.__hands = []; });
}

async function cameraState(page) {
  return page.evaluate(() => ({ ...window.__camera }));
}

/** Put the fake hand on the centre of an element inside the camera view. */
async function aimHandAt(page, locator) {
  const box = await locator.boundingBox();
  await page.evaluate(({ cx, cy }) => {
    const view = document.querySelector(".motion-view").getBoundingClientRect();
    // Inverse of VotwMotion.mapToBox for a 4:3 video shown with object-fit: cover.
    const aspect = 4 / 3;
    let width = view.width;
    let height = view.height;
    if (aspect > view.width / view.height) width = view.height * aspect;
    else height = view.width / aspect;
    const x = (cx - view.left - (view.width - width) / 2) / width;
    const y = (cy - view.top - (view.height - height) / 2) / height;
    window.__hands = [{ points: Array.from({ length: 21 }, () => ({ x, y })) }];
  }, { cx: box.x + box.width / 2, cy: box.y + box.height / 2 });
}

module.exports = { fakeMotion, setHand, setHands, clearHands, cameraState, aimHandAt };
