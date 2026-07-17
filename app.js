/* ============================================================
   Rubik's Cube Simulator — plain JS + CSS 3D transforms
   Coordinate system = CSS: x → right, y → down, z → viewer.
   Each cubie: grid position p ∈ {-1,0,1}³ and an integer 3×3
   orientation matrix m. A 90° layer turn M maps p → M·p and
   m → M·m. Cube is solved ⇔ every cubie has the same m.
   ============================================================ */

(() => {
  "use strict";

  // ---------- DOM ----------
  const cubeEl = document.getElementById("cube");
  const pivotEl = document.getElementById("pivot");
  const stageEl = document.getElementById("stage");
  const moveGrid = document.getElementById("moveGrid");
  const historyEl = document.getElementById("history");
  const moveCountEl = document.getElementById("moveCount");
  const timerEl = document.getElementById("timer");
  const solvedBanner = document.getElementById("solvedBanner");
  const solvedDetail = document.getElementById("solvedDetail");
  const scrambleBtn = document.getElementById("scrambleBtn");
  const resetBtn = document.getElementById("resetBtn");

  const cubieSize = () =>
    parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--cubie")) || 90;

  // ---------- Move definitions ----------
  // axis: rotation axis, layer: which slice, dir: sign of 90° CW turn
  const MOVES = {
    U: { axis: "y", layer: -1, dir: -1, color: "#f4f6f8", name: "Up" },
    D: { axis: "y", layer: 1, dir: 1, color: "#ffd53d", name: "Down" },
    L: { axis: "x", layer: -1, dir: -1, color: "#ff8b1f", name: "Left" },
    R: { axis: "x", layer: 1, dir: 1, color: "#e33b3b", name: "Right" },
    F: { axis: "z", layer: 1, dir: 1, color: "#2fbf4f", name: "Front" },
    B: { axis: "z", layer: -1, dir: -1, color: "#2f6fe0", name: "Back" },
  };
  const AXIS_INDEX = { x: 0, y: 1, z: 2 };

  // 90° rotation matrix about axis with sign s (cos=0, sin=s)
  function rotMatrix(axis, s) {
    if (axis === "x") return [1, 0, 0, 0, 0, -s, 0, s, 0];
    if (axis === "y") return [0, 0, s, 0, 1, 0, -s, 0, 0];
    return [0, -s, 0, s, 0, 0, 0, 0, 1]; // z
  }

  const mulMat = (a, b) => {
    const r = new Array(9);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++)
        r[i * 3 + j] =
          a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    return r;
  };

  const mulVec = (a, v) => [
    a[0] * v[0] + a[1] * v[1] + a[2] * v[2],
    a[3] * v[0] + a[4] * v[1] + a[5] * v[2],
    a[6] * v[0] + a[7] * v[1] + a[8] * v[2],
  ];

  // ---------- Build cubies ----------
  // Face specs: [cssClassColor test, transform]
  const FACES = [
    { test: (p) => p[1] === -1, color: "c-white",  rot: "rotateX(90deg)" },  // Up
    { test: (p) => p[1] === 1,  color: "c-yellow", rot: "rotateX(-90deg)" }, // Down
    { test: (p) => p[2] === 1,  color: "c-green",  rot: "" },                // Front
    { test: (p) => p[2] === -1, color: "c-blue",   rot: "rotateY(180deg)" }, // Back
    { test: (p) => p[0] === 1,  color: "c-red",    rot: "rotateY(90deg)" },  // Right
    { test: (p) => p[0] === -1, color: "c-orange", rot: "rotateY(-90deg)" }, // Left
  ];

  const cubies = [];

  function buildCube() {
    cubeEl.innerHTML = "";
    cubies.length = 0;
    for (let x = -1; x <= 1; x++)
      for (let y = -1; y <= 1; y++)
        for (let z = -1; z <= 1; z++) {
          if (x === 0 && y === 0 && z === 0) continue;
          const el = document.createElement("div");
          el.className = "cubie";
          const p = [x, y, z];
          for (const f of FACES) {
            const face = document.createElement("div");
            face.className = "face";
            if (f.test(p)) face.classList.add(f.color, "sticker");
            face.style.transform = `${f.rot} translateZ(calc(var(--cubie) / 2))`.trim();
            el.appendChild(face);
          }
          cubeEl.appendChild(el);
          cubies.push({ p, m: [1, 0, 0, 0, 1, 0, 0, 0, 1], el });
        }
    renderAll();
  }

  function baseTransform(c) {
    const s = cubieSize();
    const m = c.m;
    return (
      `translate3d(${c.p[0] * s}px, ${c.p[1] * s}px, ${c.p[2] * s}px) ` +
      `matrix3d(${m[0]},${m[3]},${m[6]},0,` +
      `${m[1]},${m[4]},${m[7]},0,` +
      `${m[2]},${m[5]},${m[8]},0,0,0,0,1)`
    );
  }

  function renderAll() {
    for (const c of cubies) c.el.style.transform = baseTransform(c);
  }

  // ---------- Move queue + animation ----------
  const queue = [];
  let animating = false;
  let epoch = 0; // bumped on reset to cancel in-flight animations

  const easeInOut = (t) =>
    t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

  function enqueue(face, prime, opts = {}) {
    queue.push({ face, prime, dur: opts.dur ?? 160, user: opts.user ?? true });
    pump();
  }

  function pump() {
    if (animating || queue.length === 0) return;
    animating = true;
    const mv = queue.shift();
    runMove(mv);
  }

  function runMove({ face, prime, dur, user }) {
    const def = MOVES[face];
    const dir = prime ? -def.dir : def.dir;
    const ai = AXIS_INDEX[def.axis];
    const layerCubies = cubies.filter((c) => Math.round(c.p[ai]) === def.layer);
    const axisUpper = def.axis.toUpperCase();
    const start = performance.now();
    const myEpoch = epoch;

    if (user) {
      registerUserMove(face + (prime ? "′" : ""));
    }

    function frame(now) {
      if (myEpoch !== epoch) return; // cancelled by reset
      const t = Math.min(1, (now - start) / dur);
      const ang = dir * 90 * easeInOut(t);
      for (const c of layerCubies) {
        c.el.style.transform = `rotate${axisUpper}(${ang}deg) ` + baseTransform(c);
      }
      if (t < 1) {
        requestAnimationFrame(frame);
      } else {
        const M = rotMatrix(def.axis, dir);
        for (const c of layerCubies) {
          c.p = mulVec(M, c.p).map(Math.round);
          c.m = mulMat(M, c.m);
          c.el.style.transform = baseTransform(c);
        }
        animating = false;
        if (user) checkSolved();
        pump();
      }
    }
    requestAnimationFrame(frame);
  }

  // ---------- Solved detection ----------
  function isSolved() {
    const ref = cubies[0].m;
    return cubies.every((c) => c.m.every((v, i) => v === ref[i]));
  }

  function checkSolved() {
    if (!scrambled || queue.length > 0 || !isSolved()) return;
    scrambled = false;
    stopTimer();
    solvedDetail.textContent = `${moveCount} moves · ${formatTime(elapsed())}`;
    solvedBanner.classList.remove("hidden");
    setTimeout(() => solvedBanner.classList.add("hidden"), 4000);
  }

  // ---------- Stats / timer ----------
  let moveCount = 0;
  let scrambled = false;
  let timerStart = null;
  let timerInterval = null;
  let frozenElapsed = 0;
  const history = [];

  const elapsed = () =>
    timerStart !== null ? performance.now() - timerStart : frozenElapsed;

  function formatTime(ms) {
    const total = Math.floor(ms / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  }

  function startTimer() {
    if (timerStart !== null) return;
    timerStart = performance.now();
    timerInterval = setInterval(() => {
      timerEl.textContent = formatTime(elapsed());
    }, 250);
  }

  function stopTimer() {
    frozenElapsed = elapsed();
    timerStart = null;
    clearInterval(timerInterval);
    timerEl.textContent = formatTime(frozenElapsed);
  }

  function resetStats() {
    moveCount = 0;
    history.length = 0;
    frozenElapsed = 0;
    timerStart = null;
    clearInterval(timerInterval);
    moveCountEl.textContent = "0";
    timerEl.textContent = "0:00";
    historyEl.textContent = "—";
  }

  function registerUserMove(label) {
    if (scrambled) startTimer();
    moveCount++;
    moveCountEl.textContent = String(moveCount);
    history.push(label);
    historyEl.textContent = history.slice(-40).join(" ");
    historyEl.scrollTop = historyEl.scrollHeight;
    solvedBanner.classList.add("hidden");
  }

  // ---------- Scramble / reset ----------
  function scramble() {
    if (animating || queue.length) return;
    resetStats();
    const faces = Object.keys(MOVES);
    let last = null;
    for (let i = 0; i < 25; i++) {
      let f;
      do {
        f = faces[Math.floor(Math.random() * faces.length)];
      } while (f === last);
      last = f;
      enqueue(f, Math.random() < 0.5, { dur: 90, user: false });
    }
    scrambled = true;
    solvedBanner.classList.add("hidden");
  }

  function reset() {
    queue.length = 0;
    epoch++;          // cancel any in-flight animation
    animating = false;
    scrambled = false;
    resetStats();
    solvedBanner.classList.add("hidden");
    for (const c of cubies) {
      // recover original position: p0 = m⁻¹·p (m is orthogonal ⇒ inverse = transpose)
      const inv = [c.m[0], c.m[3], c.m[6], c.m[1], c.m[4], c.m[7], c.m[2], c.m[5], c.m[8]];
      c.p = mulVec(inv, c.p).map(Math.round);
      c.m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    }
    renderAll();
  }

  // ---------- Move buttons ----------
  for (const face of ["U", "D", "L", "R", "F", "B"]) {
    for (const prime of [false, true]) {
      const btn = document.createElement("button");
      btn.className = "btn move-btn";
      btn.textContent = face + (prime ? "′" : "");
      btn.title = `${MOVES[face].name} — ${prime ? "counter-clockwise" : "clockwise"}`;
      const dot = document.createElement("span");
      dot.className = "dot";
      dot.style.background = MOVES[face].color;
      btn.appendChild(dot);
      btn.addEventListener("click", () => enqueue(face, prime));
      moveGrid.appendChild(btn);
    }
  }

  scrambleBtn.addEventListener("click", scramble);
  resetBtn.addEventListener("click", reset);

  // ---------- Keyboard ----------
  window.addEventListener("keydown", (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const face = e.key.toUpperCase();
    if (MOVES[face]) {
      enqueue(face, e.shiftKey);
      e.preventDefault();
    }
  });

  // ---------- Orbit (drag to rotate view) ----------
  let rx = -25, ry = -35;
  let dragging = false, lastX = 0, lastY = 0;

  const applyView = () => {
    pivotEl.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  };

  stageEl.addEventListener("pointerdown", (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    stageEl.classList.add("dragging");
    stageEl.setPointerCapture(e.pointerId);
  });

  stageEl.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    ry += (e.clientX - lastX) * 0.4;
    rx -= (e.clientY - lastY) * 0.4;
    rx = Math.max(-90, Math.min(90, rx));
    lastX = e.clientX;
    lastY = e.clientY;
    applyView();
  });

  const endDrag = () => {
    dragging = false;
    stageEl.classList.remove("dragging");
  };
  stageEl.addEventListener("pointerup", endDrag);
  stageEl.addEventListener("pointercancel", endDrag);

  // Re-render on resize (cubie size changes at the responsive breakpoint)
  window.addEventListener("resize", renderAll);

  // ---------- Go ----------
  buildCube();
  applyView();
})();
