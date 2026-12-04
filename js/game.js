/* ==========================================================================
   CALLIGRAPHY QUADRUPOLE — Core Game Engine (Vanilla JavaScript)
   HTML5 Canvas 2D + Web Audio API + Modular Physics & Collision System
   ========================================================================== */

(function () {
  "use strict";

  // --------------------------------------------------------------------------
  // 1. CONSTANTS & LOGICAL DIMENSIONS
  // --------------------------------------------------------------------------
  const LOGICAL_WIDTH = 960;
  const LOGICAL_HEIGHT = 560;
  const MAX_ATTEMPTS = 3;

  const PHYSICS = {
    baseThrust: 640,
    normalDamping: 0.93,
    highFrictionDamping: 0.78,
    zeroFrictionDamping: 0.988,
    normalMaxSpeed: 215,
    highMaxMatched: 145,
    highMaxMismatched: 68,
    zeroMaxSpeed: 305,
    centeringStrength: 3.4,
    defocusStrength: 2.15
  };

  // --------------------------------------------------------------------------
  // 2. WEB AUDIO API SOUND ENGINE
  // --------------------------------------------------------------------------
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.lastMovePulseAt = 0;
    }

    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setEnabled(value) {
      this.enabled = Boolean(value);
    }

    isEnabled() {
      return this.enabled;
    }

    playClick() {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(240, now + 0.055);

      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.065);
    }

    playFieldSwitch(mode) {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const baseFreq = mode === "NS" ? 392 : 493.88; // G4 vs B4
      const secondFreq = mode === "NS" ? 587.33 : 739.99;

      [baseFreq, secondFreq].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + idx * 0.03);
        gain.gain.setValueAtTime(0.09, now + idx * 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19 + idx * 0.03);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.03);
        osc.stop(now + 0.23 + idx * 0.03);
      });
    }

    playMovePulse(speedRatio) {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const nowMs = performance.now();
      if (nowMs - this.lastMovePulseAt < 140) return;
      this.lastMovePulseAt = nowMs;

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      const freq = 220 + Math.min(1, speedRatio) * 180;
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.08, now + 0.07);

      gain.gain.setValueAtTime(0.025, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.085);
    }

    playCollision() {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      // Low ink-splat thud
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(165, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.28);
      oscGain.gain.setValueAtTime(0.18, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

      osc.connect(oscGain);
      oscGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.31);

      // Filtered noise splash
      const bufferSize = Math.floor(ctx.sampleRate * 0.22);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.setValueAtTime(680, now);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.14, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

      noise.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(ctx.destination);
      noise.start(now);
    }

    playVictory() {
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const notes = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
      notes.forEach((freq, i) => {
        const start = now + i * 0.085;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(0.12, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.42);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.45);
      });
    }
  }

  // --------------------------------------------------------------------------
  // 3. GEOMETRY & SPINE BUILDERS
  // --------------------------------------------------------------------------
  function buildSmoothSpine(waypoints, cornerRadius) {
    const dense = [];
    const sampleStep = 5;

    for (let i = 0; i < waypoints.length - 1; i++) {
      const p0 = waypoints[i];
      const p1 = waypoints[i + 1];
      const dx = p1.x - p0.x;
      const dy = p1.y - p0.y;
      const segLen = Math.hypot(dx, dy);
      const ux = dx / segLen;
      const uy = dy / segLen;

      const trimStart = i === 0 ? 0 : Math.min(cornerRadius, segLen * 0.4);
      const trimEnd = i === waypoints.length - 2 ? 0 : Math.min(cornerRadius, segLen * 0.4);

      const startPt = { x: p0.x + ux * trimStart, y: p0.y + uy * trimStart };
      const endPt = { x: p1.x - ux * trimEnd, y: p1.y - uy * trimEnd };

      // Straight portion
      const straightLen = Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y);
      const steps = Math.max(2, Math.ceil(straightLen / sampleStep));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        dense.push({
          x: startPt.x + (endPt.x - startPt.x) * t,
          y: startPt.y + (endPt.y - startPt.y) * t
        });
      }

      // Rounded quadratic corner into next segment
      if (i < waypoints.length - 2) {
        const p2 = waypoints[i + 2];
        const dx2 = p2.x - p1.x;
        const dy2 = p2.y - p1.y;
        const segLen2 = Math.hypot(dx2, dy2);
        const ux2 = dx2 / segLen2;
        const uy2 = dy2 / segLen2;
        const trimNext = Math.min(cornerRadius, segLen2 * 0.4);
        const afterPt = { x: p1.x + ux2 * trimNext, y: p1.y + uy2 * trimNext };

        const arcSteps = 14;
        for (let a = 1; a < arcSteps; a++) {
          const t = a / arcSteps;
          const omt = 1 - t;
          dense.push({
            x: omt * omt * endPt.x + 2 * omt * t * p1.x + t * t * afterPt.x,
            y: omt * omt * endPt.y + 2 * omt * t * p1.y + t * t * afterPt.y
          });
        }
      }
    }

    // Compute cumulative distance, tangents, normals, and normalized progress
    let totalDist = 0;
    const spine = [];
    for (let i = 0; i < dense.length; i++) {
      if (i > 0) {
        totalDist += Math.hypot(dense[i].x - dense[i - 1].x, dense[i].y - dense[i - 1].y);
      }
      const prev = dense[Math.max(0, i - 1)];
      const next = dense[Math.min(dense.length - 1, i + 1)];
      const tdx = next.x - prev.x;
      const tdy = next.y - prev.y;
      const tLen = Math.hypot(tdx, tdy) || 1;
      const tx = tdx / tLen;
      const ty = tdy / tLen;
      spine.push({
        x: dense[i].x,
        y: dense[i].y,
        tx,
        ty,
        nx: -ty,
        ny: tx,
        dist: totalDist,
        progress: 0
      });
    }

    for (let i = 0; i < spine.length; i++) {
      spine[i].progress = totalDist > 0 ? spine[i].dist / totalDist : 0;
    }

    return { points: spine, totalLength: totalDist };
  }

  function pointAtProgress(spinePoints, progress) {
    const clamped = Math.max(0, Math.min(1, progress));
    for (let i = 1; i < spinePoints.length; i++) {
      if (spinePoints[i].progress >= clamped) {
        const a = spinePoints[i - 1];
        const b = spinePoints[i];
        const span = b.progress - a.progress || 1;
        const t = (clamped - a.progress) / span;
        const tx = a.tx + (b.tx - a.tx) * t;
        const ty = a.ty + (b.ty - a.ty) * t;
        const tLen = Math.hypot(tx, ty) || 1;
        const ux = tx / tLen;
        const uy = ty / tLen;
        return {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          tx: ux,
          ty: uy,
          nx: -uy,
          ny: ux,
          progress: clamped
        };
      }
    }
    return spinePoints[spinePoints.length - 1];
  }

  function findClosestSpineInfo(spinePoints, x, y) {
    let bestIdx = 0;
    let bestDistSq = Infinity;

    for (let i = 0; i < spinePoints.length; i++) {
      const dx = x - spinePoints[i].x;
      const dy = y - spinePoints[i].y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }

    // Refine projection on adjacent segments
    const candidateIndices = [];
    if (bestIdx > 0) candidateIndices.push([bestIdx - 1, bestIdx]);
    if (bestIdx < spinePoints.length - 1) candidateIndices.push([bestIdx, bestIdx + 1]);

    let closest = {
      x: spinePoints[bestIdx].x,
      y: spinePoints[bestIdx].y,
      tx: spinePoints[bestIdx].tx,
      ty: spinePoints[bestIdx].ty,
      nx: spinePoints[bestIdx].nx,
      ny: spinePoints[bestIdx].ny,
      progress: spinePoints[bestIdx].progress,
      distSq: bestDistSq
    };

    for (const [iA, iB] of candidateIndices) {
      const a = spinePoints[iA];
      const b = spinePoints[iB];
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abLenSq = abx * abx + aby * aby || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (y - a.y) * aby) / abLenSq));
      const px = a.x + abx * t;
      const py = a.y + aby * t;
      const dx = x - px;
      const dy = y - py;
      const dSq = dx * dx + dy * dy;

      if (dSq < closest.distSq) {
        const tx = a.tx + (b.tx - a.tx) * t;
        const ty = a.ty + (b.ty - a.ty) * t;
        const tLen = Math.hypot(tx, ty) || 1;
        const ux = tx / tLen;
        const uy = ty / tLen;
        closest = {
          x: px,
          y: py,
          tx: ux,
          ty: uy,
          nx: -uy,
          ny: ux,
          progress: a.progress + (b.progress - a.progress) * t,
          distSq: dSq
        };
      }
    }

    closest.dist = Math.sqrt(closest.distSq);
    return closest;
  }

  // --------------------------------------------------------------------------
  // 4. LEVEL CONFIGURATIONS — EXACTLY TWO LEVELS
  // --------------------------------------------------------------------------
  const LEVEL_CONFIGS = {
    1: {
      id: 1,
      title: "The First Ink Journey",
      difficulty: "Easy — Tutorial",
      tubeRadius: 40,
      ionRadius: 10,
      cornerRadius: 48,
      initialField: "EW",
      showTutorial: true,
      waypoints: [
        { x: 110, y: 145 },
        { x: 455, y: 145 },
        { x: 455, y: 400 },
        { x: 845, y: 400 }
      ],
      // Exactly 1 Zero-Friction zone and 1 High-Friction station
      frictionZones: [
        { start: 0.14, end: 0.34, type: "zero", label: "Zero-Friction", labelSide: 1 },
        { start: 0.64, end: 0.81, type: "high", label: "High-Friction", labelSide: 1 }
      ],
      // Clearly visible 4-pole quadrupole mechanisms
      quadrupoles: [
        { progress: 0.24, label: "E–W Station" },
        { progress: 0.50, label: "N–S Station" },
        { progress: 0.72, label: "E–W Resonance" }
      ],
      // Exactly 1 Ink Spill obstacle
      inkSpills: [
        { progress: 0.89, offset: -18, radius: 15 }
      ]
    },
    2: {
      id: 2,
      title: "The Complex Calligraphy Route",
      difficulty: "Medium — Advanced Puzzle",
      tubeRadius: 33,
      ionRadius: 9,
      cornerRadius: 38,
      initialField: "EW",
      showTutorial: false,
      waypoints: [
        { x: 95, y: 115 },
        { x: 365, y: 115 },
        { x: 365, y: 305 },
        { x: 145, y: 305 },
        { x: 145, y: 470 },
        { x: 585, y: 470 },
        { x: 585, y: 155 },
        { x: 865, y: 155 }
      ],
      // Multiple alternating High-Friction and Zero-Friction zones
      frictionZones: [
        { start: 0.06, end: 0.14, type: "zero", label: "Zero-Friction", labelSide: 1 },
        { start: 0.18, end: 0.27, type: "high", label: "High-Friction", labelSide: -1 },
        { start: 0.31, end: 0.40, type: "zero", label: "Zero-Friction", labelSide: 1 },
        { start: 0.51, end: 0.63, type: "high", label: "High-Friction", labelSide: -1 },
        { start: 0.68, end: 0.79, type: "zero", label: "Zero-Friction", labelSide: 1 },
        { start: 0.85, end: 0.93, type: "high", label: "High-Friction", labelSide: 1 }
      ],
      // Multiple quadrupole mechanisms
      quadrupoles: [
        { progress: 0.10, label: "Q1" },
        { progress: 0.23, label: "Q2" },
        { progress: 0.36, label: "Q3" },
        { progress: 0.57, label: "Q4" },
        { progress: 0.74, label: "Q5" }
      ],
      // Four strategically placed ink spill obstacles
      inkSpills: [
        { progress: 0.12, offset: 15, radius: 12 },
        { progress: 0.36, offset: -15, radius: 12 },
        { progress: 0.58, offset: 15, radius: 13 },
        { progress: 0.77, offset: -15, radius: 12 }
      ]
    }
  };

  function compileLevel(config) {
    const spine = buildSmoothSpine(config.waypoints, config.cornerRadius);
    const startPt = spine.points[0];
    const goalPt = spine.points[spine.points.length - 1];

    const quadrupoles = config.quadrupoles.map((q) => {
      const pt = pointAtProgress(spine.points, q.progress);
      return {
        x: pt.x,
        y: pt.y,
        tx: pt.tx,
        ty: pt.ty,
        label: q.label,
        preferredMode: Math.abs(pt.tx) >= Math.abs(pt.ty) ? "EW" : "NS"
      };
    });

    const inkSpills = config.inkSpills.map((spill) => {
      const pt = pointAtProgress(spine.points, spill.progress);
      const cx = pt.x + pt.nx * spill.offset;
      const cy = pt.y + pt.ny * spill.offset;
      // Pre-generate deterministic ink blot lobes so it looks organic & hand-painted
      const lobes = [];
      for (let i = 0; i < 7; i++) {
        const angle = (i / 7) * Math.PI * 2;
        const rScale = 0.58 + ((i * 37) % 10) * 0.04;
        lobes.push({
          ox: Math.cos(angle) * spill.radius * 0.42,
          oy: Math.sin(angle) * spill.radius * 0.42,
          r: spill.radius * rScale
        });
      }
      return { x: cx, y: cy, radius: spill.radius, lobes };
    });

    return {
      ...config,
      spine,
      startPt,
      goalPt,
      quadrupoles,
      inkSpills
    };
  }

  // --------------------------------------------------------------------------
  // 5. DOM REFERENCES & GAME STATE
  // --------------------------------------------------------------------------
  const sound = new SoundEngine();

  const screens = {
    menu: document.getElementById("screen-menu"),
    howto: document.getElementById("screen-howto"),
    levels: document.getElementById("screen-levels"),
    game: document.getElementById("screen-game")
  };

  const overlays = {
    tutorial: document.getElementById("overlay-tutorial"),
    pause: document.getElementById("overlay-pause"),
    fail: document.getElementById("overlay-fail"),
    lvl1Win: document.getElementById("overlay-level1-win"),
    finalWin: document.getElementById("overlay-final-win")
  };

  const ui = {
    btnPlay: document.getElementById("btn-play"),
    btnHowTo: document.getElementById("btn-howto"),
    btnSoundMenu: document.getElementById("btn-sound-menu"),
    btnHowToLevels: document.getElementById("btn-howto-levels"),
    btnHowToBack: document.getElementById("btn-howto-back"),
    btnStartLvl1: document.getElementById("btn-start-level1"),
    btnStartLvl2: document.getElementById("btn-start-level2"),
    btnLevelsBack: document.getElementById("btn-levels-back"),
    badgeLvl1Clear: document.getElementById("badge-lvl1-clear"),
    badgeLvl2Clear: document.getElementById("badge-lvl2-clear"),

    hudLevelBadge: document.getElementById("hud-level-badge"),
    hudLevelName: document.getElementById("hud-level-name"),
    hudProgressFill: document.getElementById("hud-progress-fill"),
    hudProgressText: document.getElementById("hud-progress-text"),
    hudFieldBadge: document.getElementById("hud-field-badge"),
    hudZoneBadge: document.getElementById("hud-zone-badge"),
    hudAttempts: document.getElementById("hud-attempts"),

    btnSoundGame: document.getElementById("btn-sound-game"),
    btnHelpGame: document.getElementById("btn-help-game"),
    btnPause: document.getElementById("btn-pause"),
    btnRestart: document.getElementById("btn-restart"),
    btnMenuGame: document.getElementById("btn-menu-game"),

    btnTutorialStart: document.getElementById("btn-tutorial-start"),
    btnResume: document.getElementById("btn-resume"),
    btnPauseRestart: document.getElementById("btn-pause-restart"),
    btnPauseMenu: document.getElementById("btn-pause-menu"),

    failTitle: document.getElementById("fail-title"),
    failMessage: document.getElementById("fail-message"),
    failAttemptsNote: document.getElementById("fail-attempts-note"),
    btnRetry: document.getElementById("btn-retry"),
    btnFailRestart: document.getElementById("btn-fail-restart"),
    btnFailMenu: document.getElementById("btn-fail-menu"),

    lvl1Stats: document.getElementById("lvl1-stats"),
    btnContinueLvl2: document.getElementById("btn-continue-level2"),
    btnLvl1Replay: document.getElementById("btn-lvl1-replay"),
    btnLvl1Menu: document.getElementById("btn-lvl1-menu"),

    lvl2Stats: document.getElementById("lvl2-stats"),
    btnFinalReplay: document.getElementById("btn-final-replay"),
    btnFinalLevels: document.getElementById("btn-final-levels"),
    btnFinalMenu: document.getElementById("btn-final-menu"),

    btnSwitchField: document.getElementById("btn-switch-field"),
    miniCompass: document.getElementById("mini-compass"),
    fieldBtnSub: document.getElementById("field-btn-sub"),
    dpadButtons: document.querySelectorAll(".dpad-btn")
  };

  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const compiledLevels = {
    1: compileLevel(LEVEL_CONFIGS[1]),
    2: compileLevel(LEVEL_CONFIGS[2])
  };

  // Pre-rendered parchment backdrop cache per level
  const parchmentCache = {};

  const state = {
    activeScreen: "menu",
    currentLevelId: 1,
    status: "idle", // 'idle' | 'tutorial' | 'playing' | 'paused' | 'splashing' | 'failed' | 'celebrating' | 'won'
    attemptsLeft: MAX_ATTEMPTS,
    fieldMode: "EW", // 'EW' | 'NS'
    fieldPulse: 0,
    shakeTime: 0,
    nearWall: false,
    pendingTimerId: null,
    elapsedSeconds: 0,
    progress: 0,
    currentZoneType: "normal",
    currentSegmentPreferred: "EW",
    fieldMatched: true,
    completedLevels: { 1: false, 2: false },
    ion: {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      trail: []
    },
    input: {
      up: false,
      down: false,
      left: false,
      right: false
    },
    particles: [],
    lastFrameMs: 0,
    rafId: null
  };

  // --------------------------------------------------------------------------
  // 6. SCREEN & OVERLAY NAVIGATION
  // --------------------------------------------------------------------------
  function clearPendingOutcome() {
    if (state.pendingTimerId !== null) {
      clearTimeout(state.pendingTimerId);
      state.pendingTimerId = null;
    }
  }

  function clearInputs() {
    state.input.up = false;
    state.input.down = false;
    state.input.left = false;
    state.input.right = false;
    ui.dpadButtons.forEach((btn) => btn.classList.remove("is-active"));
  }

  function hideAllOverlays() {
    Object.values(overlays).forEach((el) => {
      el.hidden = true;
    });
  }

  function showScreen(name) {
    clearPendingOutcome();
    clearInputs();
    state.activeScreen = name;
    Object.entries(screens).forEach(([key, el]) => {
      el.classList.toggle("screen--active", key === name);
    });

    if (name !== "game") {
      state.status = "idle";
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = null;
      }
    }
    updateCompletionBadges();
  }

  function updateCompletionBadges() {
    ui.badgeLvl1Clear.hidden = !state.completedLevels[1];
    ui.badgeLvl2Clear.hidden = !state.completedLevels[2];
  }

  function syncSoundButtons() {
    const label = sound.isEnabled() ? "Sound: On" : "Sound: Off";
    ui.btnSoundMenu.textContent = label;
    ui.btnSoundMenu.setAttribute("aria-pressed", String(sound.isEnabled()));
    ui.btnSoundGame.textContent = label;
    ui.btnSoundGame.setAttribute("aria-pressed", String(sound.isEnabled()));
  }

  function toggleSound() {
    sound.setEnabled(!sound.isEnabled());
    syncSoundButtons();
    if (sound.isEnabled()) {
      sound.playClick();
    }
  }

  // --------------------------------------------------------------------------
  // 7. LEVEL LIFECYCLE & HUD SYNCHRONIZATION
  // --------------------------------------------------------------------------
  function startLevel(levelId, preserveAttempts) {
    const lvl = compiledLevels[levelId];
    if (!lvl) return;

    clearPendingOutcome();
    state.currentLevelId = levelId;
    if (!preserveAttempts) {
      state.attemptsLeft = MAX_ATTEMPTS;
    }

    state.ion.x = lvl.startPt.x;
    state.ion.y = lvl.startPt.y;
    state.ion.vx = 0;
    state.ion.vy = 0;
    state.ion.trail = [];
    state.particles = [];
    state.fieldMode = lvl.initialField;
    state.fieldPulse = 1;
    state.shakeTime = 0;
    state.nearWall = false;
    state.elapsedSeconds = 0;
    state.progress = 0;
    state.currentZoneType = "normal";
    state.currentSegmentPreferred = "EW";
    state.fieldMatched = true;

    clearInputs();
    hideAllOverlays();
    showScreen("game");
    resizeCanvas();

    if (lvl.showTutorial && !preserveAttempts) {
      state.status = "tutorial";
      overlays.tutorial.hidden = false;
    } else {
      state.status = "playing";
    }

    updateHud();
    syncFieldControlsUI();
    state.lastFrameMs = performance.now();
    if (!state.rafId) {
      state.rafId = requestAnimationFrame(gameLoop);
    }
  }

  function retryCurrentLevel() {
    if (state.attemptsLeft <= 0) {
      startLevel(state.currentLevelId, false);
    } else {
      startLevel(state.currentLevelId, true);
    }
  }

  function restartCurrentLevel() {
    startLevel(state.currentLevelId, false);
  }

  function togglePause() {
    if (state.activeScreen !== "game") return;
    if (state.status === "playing") {
      clearInputs();
      state.status = "paused";
      overlays.pause.hidden = false;
      ui.btnPause.textContent = "Resume";
    } else if (state.status === "paused") {
      overlays.pause.hidden = true;
      state.status = "playing";
      state.lastFrameMs = performance.now();
      ui.btnPause.textContent = "Pause";
    }
  }

  function switchQuadrupoleField() {
    if (state.activeScreen !== "game") return;
    if (state.status !== "playing" && state.status !== "tutorial") return;

    state.fieldMode = state.fieldMode === "EW" ? "NS" : "EW";
    state.fieldPulse = 1;
    sound.playFieldSwitch(state.fieldMode);
    syncFieldControlsUI();
    updateHud();
  }

  function syncFieldControlsUI() {
    const isNS = state.fieldMode === "NS";
    ui.miniCompass.setAttribute("data-mode", state.fieldMode);
    ui.fieldBtnSub.textContent = isNS
      ? "Active: North–South (Vertical) • [Space]"
      : "Active: East–West (Horizontal) • [Space]";

    ui.hudFieldBadge.textContent = isNS ? "N–S Poles" : "E–W Poles";
    ui.hudFieldBadge.classList.toggle("hud-pill--field-ns", isNS);
    ui.hudFieldBadge.classList.toggle("hud-pill--field-ew", !isNS);
  }

  function updateHud() {
    const lvl = compiledLevels[state.currentLevelId];
    ui.hudLevelBadge.textContent = `Level ${lvl.id}`;
    ui.hudLevelName.textContent = lvl.title;

    const pct = Math.round(state.progress * 100);
    ui.hudProgressFill.style.width = `${pct}%`;
    ui.hudProgressText.textContent = `${pct}%`;

    ui.hudAttempts.textContent = `${state.attemptsLeft} / ${MAX_ATTEMPTS}`;
    ui.btnPause.textContent = state.status === "paused" ? "Resume" : "Pause";

    ui.hudZoneBadge.classList.remove("hud-pill--zone-high", "hud-pill--zone-zero");
    if (state.currentZoneType === "high") {
      ui.hudZoneBadge.textContent = "High-Friction";
      ui.hudZoneBadge.classList.add("hud-pill--zone-high");
    } else if (state.currentZoneType === "zero") {
      ui.hudZoneBadge.textContent = "Zero-Friction";
      ui.hudZoneBadge.classList.add("hud-pill--zone-zero");
    } else {
      ui.hudZoneBadge.textContent = "Inkway";
    }
  }

  // --------------------------------------------------------------------------
  // 8. CORE GAMEPLAY MECHANICS (PHYSICS, ZONES, COLLISIONS, OUTCOMES)
  // --------------------------------------------------------------------------
  function getFrictionZoneAt(lvl, progress) {
    for (const z of lvl.frictionZones) {
      if (progress >= z.start && progress <= z.end) {
        return z.type;
      }
    }
    return "normal";
  }

  function updateIonPhysics(dt) {
    const lvl = compiledLevels[state.currentLevelId];
    const spineInfo = findClosestSpineInfo(lvl.spine.points, state.ion.x, state.ion.y);

    state.progress = Math.max(state.progress, spineInfo.progress);
    state.nearWall = spineInfo.dist + lvl.ionRadius > lvl.tubeRadius * 0.78;
    const zoneType = getFrictionZoneAt(lvl, spineInfo.progress);
    state.currentZoneType = zoneType;

    // Determine corridor axis & whether current quadrupole field matches
    const isHorizontalCorridor = Math.abs(spineInfo.tx) >= Math.abs(spineInfo.ty);
    state.currentSegmentPreferred = isHorizontalCorridor ? "EW" : "NS";
    const matched = state.fieldMode === state.currentSegmentPreferred;
    state.fieldMatched = matched;

    // Player directional input vector
    let ix = (state.input.right ? 1 : 0) - (state.input.left ? 1 : 0);
    let iy = (state.input.down ? 1 : 0) - (state.input.up ? 1 : 0);
    const iLen = Math.hypot(ix, iy);
    if (iLen > 0) {
      ix /= iLen;
      iy /= iLen;
    }

    // Thrust multiplier based on friction zone & quadrupole alignment
    let thrustMult = 1;
    let maxSpeed = PHYSICS.normalMaxSpeed;
    let baseDamping = PHYSICS.normalDamping;

    if (zoneType === "high") {
      baseDamping = PHYSICS.highFrictionDamping;
      thrustMult = matched ? 1.95 : 0.42;
      maxSpeed = matched ? PHYSICS.highMaxMatched : PHYSICS.highMaxMismatched;
    } else if (zoneType === "zero") {
      baseDamping = PHYSICS.zeroFrictionDamping;
      thrustMult = 0.96;
      maxSpeed = PHYSICS.zeroMaxSpeed;
    } else {
      thrustMult = matched ? 1.06 : 0.8;
    }

    let ax = ix * PHYSICS.baseThrust * thrustMult;
    let ay = iy * PHYSICS.baseThrust * thrustMult;

    // Quadrupole saddle force: stabilizes toward centerline when matched,
    // gently defocuses laterally when mismatched
    const toCenterX = spineInfo.x - state.ion.x;
    const toCenterY = spineInfo.y - state.ion.y;

    if (matched) {
      ax += toCenterX * PHYSICS.centeringStrength;
      ay += toCenterY * PHYSICS.centeringStrength;
    } else {
      const dist = spineInfo.dist;
      if (dist > 2) {
        const awayX = -toCenterX / dist;
        const awayY = -toCenterY / dist;
        const pushMag = (28 + dist * 1.4) * (zoneType === "high" ? 0.75 : 1.0);
        ax += awayX * pushMag;
        ay += awayY * pushMag;
      } else {
        // Subtle lateral nudge along local normal when right on centerline
        ax += spineInfo.nx * 24;
        ay += spineInfo.ny * 24;
      }
    }

    // Integrate velocity with frame-rate-independent damping
    state.ion.vx += ax * dt;
    state.ion.vy += ay * dt;

    const dampFactor = Math.pow(baseDamping, dt * 60);
    state.ion.vx *= dampFactor;
    state.ion.vy *= dampFactor;

    const speed = Math.hypot(state.ion.vx, state.ion.vy);
    if (speed > maxSpeed) {
      const scale = maxSpeed / speed;
      state.ion.vx *= scale;
      state.ion.vy *= scale;
    }

    state.ion.x += state.ion.vx * dt;
    state.ion.y += state.ion.vy * dt;

    if (iLen > 0 && speed > 28) {
      sound.playMovePulse(speed / PHYSICS.zeroMaxSpeed);
    }

    // Update glowing particle trail
    state.ion.trail.push({
      x: state.ion.x,
      y: state.ion.y,
      life: 1
    });
    if (state.ion.trail.length > 20) {
      state.ion.trail.shift();
    }
    for (const t of state.ion.trail) {
      t.life -= dt * 2.6;
    }
    state.ion.trail = state.ion.trail.filter((t) => t.life > 0);
  }

  function detectCollisions() {
    const lvl = compiledLevels[state.currentLevelId];

    // 1. Check Win Condition (Ink Collection Vessel)
    const distToGoal = Math.hypot(state.ion.x - lvl.goalPt.x, state.ion.y - lvl.goalPt.y);
    if (distToGoal <= lvl.tubeRadius * 0.62) {
      triggerLevelComplete();
      return;
    }

    // 2. Check Ink Spill Obstacles
    for (const spill of lvl.inkSpills) {
      const dist = Math.hypot(state.ion.x - spill.x, state.ion.y - spill.y);
      if (dist < lvl.ionRadius + spill.radius * 0.85) {
        spawnInkSplash(state.ion.x, state.ion.y, "#1a110b", 28);
        triggerFailure("Ink Spilled!", "The drifting ion collided with an ink spill obstacle.");
        return;
      }
    }

    // 3. Check Safe Tube Boundaries
    const spineInfo = findClosestSpineInfo(lvl.spine.points, state.ion.x, state.ion.y);
    if (spineInfo.dist + lvl.ionRadius > lvl.tubeRadius) {
      spawnInkSplash(state.ion.x, state.ion.y, "#7c2d12", 24);
      triggerFailure("Left the Scroll Route!", "The ion drifted outside the safe calligraphy tube.");
    }
  }

  function spawnInkSplash(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 45 + Math.random() * 190;
      state.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2 + Math.random() * 5,
        color,
        life: 0.7 + Math.random() * 0.5,
        maxLife: 1.2
      });
    }
  }

  function spawnVictoryBurst(x, y) {
    const palette = ["#38bdf8", "#a78bfa", "#fbbf24", "#34d399"];
    for (let i = 0; i < 55; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 60 + Math.random() * 240;
      state.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 2.5 + Math.random() * 4.5,
        color: palette[i % palette.length],
        life: 1.0 + Math.random() * 0.8,
        maxLife: 1.8
      });
    }
  }

  function triggerFailure(title, detail) {
    clearPendingOutcome();
    clearInputs();
    sound.playCollision();
    state.status = "splashing";
    state.shakeTime = 0.32;
    state.attemptsLeft = Math.max(0, state.attemptsLeft - 1);
    updateHud();

    if (state.attemptsLeft > 0) {
      ui.failTitle.textContent = title;
      ui.failMessage.textContent = detail;
      ui.failAttemptsNote.textContent = `Remaining attempts: ${state.attemptsLeft} of ${MAX_ATTEMPTS}`;
      ui.btnRetry.textContent = "Retry";
      ui.btnRetry.hidden = false;
    } else {
      ui.failTitle.textContent = "Out of Attempts!";
      ui.failMessage.textContent = "All studio ink vials for this run were expended.";
      ui.failAttemptsNote.textContent = "Restart the level to replenish 3 fresh attempts.";
      ui.btnRetry.hidden = true;
    }

    state.pendingTimerId = setTimeout(() => {
      state.pendingTimerId = null;
      if (state.activeScreen === "game" && state.status === "splashing") {
        state.status = "failed";
        overlays.fail.hidden = false;
      }
    }, 420);
  }

  function triggerLevelComplete() {
    clearPendingOutcome();
    clearInputs();
    sound.playVictory();
    state.status = "celebrating";
    state.progress = 1;
    state.completedLevels[state.currentLevelId] = true;
    updateHud();
    updateCompletionBadges();

    const lvl = compiledLevels[state.currentLevelId];
    spawnVictoryBurst(lvl.goalPt.x, lvl.goalPt.y);

    const timeText = state.elapsedSeconds.toFixed(1);
    if (state.currentLevelId === 1) {
      ui.lvl1Stats.textContent = `Completed in ${timeText}s with ${state.attemptsLeft} of ${MAX_ATTEMPTS} attempts remaining.`;
    } else {
      ui.lvl2Stats.textContent = `Mastered in ${timeText}s with ${state.attemptsLeft} of ${MAX_ATTEMPTS} attempts remaining. All scroll commissions are complete!`;
    }

    state.pendingTimerId = setTimeout(() => {
      state.pendingTimerId = null;
      if (state.activeScreen === "game" && state.status === "celebrating") {
        state.status = "won";
        if (state.currentLevelId === 1) {
          overlays.lvl1Win.hidden = false;
        } else {
          overlays.finalWin.hidden = false;
        }
      }
    }, 580);
  }

  function updateParticles(dt) {
    for (const p of state.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.pow(0.92, dt * 60);
      p.vy *= Math.pow(0.92, dt * 60);
      p.life -= dt;
    }
    state.particles = state.particles.filter((p) => p.life > 0);
  }

  // --------------------------------------------------------------------------
  // 9. CANVAS RENDERING PIPELINE
  // --------------------------------------------------------------------------
  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(LOGICAL_WIDTH * dpr);
    canvas.height = Math.round(LOGICAL_HEIGHT * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function getParchmentBackdrop(levelId) {
    if (parchmentCache[levelId]) return parchmentCache[levelId];

    const off = document.createElement("canvas");
    off.width = LOGICAL_WIDTH;
    off.height = LOGICAL_HEIGHT;
    const octx = off.getContext("2d");

    // Warm parchment base gradient
    const bgGrad = octx.createRadialGradient(480, 260, 80, 480, 280, 580);
    bgGrad.addColorStop(0, "#f7ecd5");
    bgGrad.addColorStop(0.65, "#ead6b0");
    bgGrad.addColorStop(1, "#d5b884");
    octx.fillStyle = bgGrad;
    octx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Subtle paper grain & studio desk fibers
    for (let i = 0; i < 240; i++) {
      const rx = ((i * 197) % LOGICAL_WIDTH);
      const ry = ((i * 313) % LOGICAL_HEIGHT);
      const w = 8 + (i % 24);
      octx.fillStyle = i % 2 === 0 ? "rgba(110, 74, 42, 0.035)" : "rgba(255, 252, 240, 0.08)";
      octx.fillRect(rx, ry, w, 1.5);
    }

    // Subtle ink-studio grid lines
    octx.strokeStyle = "rgba(109, 79, 56, 0.08)";
    octx.lineWidth = 1;
    for (let x = 40; x < LOGICAL_WIDTH; x += 60) {
      octx.beginPath();
      octx.moveTo(x, 22);
      octx.lineTo(x, LOGICAL_HEIGHT - 22);
      octx.stroke();
    }
    for (let y = 40; y < LOGICAL_HEIGHT; y += 60) {
      octx.beginPath();
      octx.moveTo(22, y);
      octx.lineTo(LOGICAL_WIDTH - 22, y);
      octx.stroke();
    }

    // Outer hand-ruled scroll frame
    octx.strokeStyle = "rgba(74, 50, 34, 0.45)";
    octx.lineWidth = 2.5;
    octx.strokeRect(16, 16, LOGICAL_WIDTH - 32, LOGICAL_HEIGHT - 32);
    octx.strokeStyle = "rgba(163, 43, 32, 0.3)";
    octx.lineWidth = 1;
    octx.strokeRect(23, 23, LOGICAL_WIDTH - 46, LOGICAL_HEIGHT - 46);

    // Studio corner calligraphy brush & seal embellishments
    drawStudioDecor(octx, levelId);

    parchmentCache[levelId] = off;
    return off;
  }

  function drawStudioDecor(octx, levelId) {
    // Decorative brush rest in top-right or bottom-left corner
    octx.save();
    octx.strokeStyle = "rgba(59, 40, 28, 0.22)";
    octx.lineWidth = 4;
    octx.lineCap = "round";
    octx.beginPath();
    octx.moveTo(48, LOGICAL_HEIGHT - 44);
    octx.lineTo(155, LOGICAL_HEIGHT - 44);
    octx.stroke();

    // Vermilion studio stamp watermark
    octx.fillStyle = "rgba(163, 43, 32, 0.16)";
    octx.strokeStyle = "rgba(163, 43, 32, 0.35)";
    octx.lineWidth = 2;
    octx.fillRect(LOGICAL_WIDTH - 76, LOGICAL_HEIGHT - 76, 38, 38);
    octx.strokeRect(LOGICAL_WIDTH - 76, LOGICAL_HEIGHT - 76, 38, 38);
    octx.fillStyle = "rgba(163, 43, 32, 0.45)";
    octx.font = "bold 12px Georgia, serif";
    octx.textAlign = "center";
    octx.textBaseline = "middle";
    octx.fillText(levelId === 1 ? "一" : "二", LOGICAL_WIDTH - 57, LOGICAL_HEIGHT - 57);

    if (levelId === 2) {
      // Extra calligraphy ink-wash rings, bamboo brush & inkstone motif for Level 2
      octx.strokeStyle = "rgba(74, 50, 34, 0.13)";
      octx.lineWidth = 5;
      octx.beginPath();
      octx.arc(820, 445, 58, 0.3, Math.PI * 1.72);
      octx.stroke();

      octx.beginPath();
      octx.arc(820, 445, 42, 1.1, Math.PI * 1.9);
      octx.stroke();

      // Bamboo calligraphy brush resting along bottom-right desk edge
      octx.strokeStyle = "rgba(92, 58, 30, 0.32)";
      octx.lineWidth = 6;
      octx.beginPath();
      octx.moveTo(645, 524);
      octx.lineTo(760, 524);
      octx.stroke();

      // Brush bristles tip
      octx.fillStyle = "rgba(34, 23, 16, 0.34)";
      octx.beginPath();
      octx.moveTo(645, 521);
      octx.lineTo(626, 524);
      octx.lineTo(645, 527);
      octx.closePath();
      octx.fill();

      // Corner brass scroll clasps
      octx.strokeStyle = "rgba(184, 132, 53, 0.38)";
      octx.lineWidth = 2;
      octx.strokeRect(23, 23, 16, 16);
      octx.strokeRect(LOGICAL_WIDTH - 39, 23, 16, 16);
    }
    octx.restore();
  }

  function strokeSpineSubpath(points, startProg, endProg) {
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p.progress >= startProg && p.progress <= endProg) {
        if (!started) {
          ctx.moveTo(p.x, p.y);
          started = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
    }
  }

  function drawTubePath(lvl, time) {
    const pts = lvl.spine.points;
    const width = lvl.tubeRadius * 2;

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Soft drop shadow beneath hand-drawn tube
    strokeSpineSubpath(pts, 0, 1);
    ctx.strokeStyle = "rgba(34, 23, 16, 0.22)";
    ctx.lineWidth = width + 14;
    ctx.stroke();

    // Outer dark ink brush border
    strokeSpineSubpath(pts, 0, 1);
    ctx.strokeStyle = "#2b1b12";
    ctx.lineWidth = width + 8;
    ctx.stroke();

    // Inner parchment channel
    strokeSpineSubpath(pts, 0, 1);
    ctx.strokeStyle = "#f9f1de";
    ctx.lineWidth = width;
    ctx.stroke();

    // Draw Friction Zones along the tube interior
    for (const zone of lvl.frictionZones) {
      if (zone.type === "high") {
        // Darkened textured charcoal-amber ink section
        strokeSpineSubpath(pts, zone.start, zone.end);
        ctx.strokeStyle = "#3f2718";
        ctx.lineWidth = width - 4;
        ctx.stroke();

        // Cross-hatched texture streaks
        for (let p = zone.start + 0.01; p < zone.end - 0.01; p += 0.018) {
          const pt = pointAtProgress(pts, p);
          ctx.strokeStyle = "rgba(234, 88, 12, 0.42)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(pt.x - pt.nx * (lvl.tubeRadius - 8), pt.y - pt.ny * (lvl.tubeRadius - 8));
          ctx.lineTo(pt.x + pt.nx * (lvl.tubeRadius - 8), pt.y + pt.ny * (lvl.tubeRadius - 8));
          ctx.stroke();
        }
      } else if (zone.type === "zero") {
        // Luminous smooth jade/teal section
        strokeSpineSubpath(pts, zone.start, zone.end);
        ctx.strokeStyle = "rgba(20, 184, 166, 0.28)";
        ctx.lineWidth = width - 2;
        ctx.stroke();

        // Animated gliding chevrons
        const phase = (time * 0.14) % 0.04;
        for (let p = zone.start + phase; p < zone.end - 0.01; p += 0.04) {
          const pt = pointAtProgress(pts, p);
          ctx.strokeStyle = "rgba(13, 148, 136, 0.78)";
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(pt.x - pt.nx * 10 - pt.tx * 5, pt.y - pt.ny * 10 - pt.ty * 5);
          ctx.lineTo(pt.x + pt.tx * 6, pt.y + pt.ty * 6);
          ctx.lineTo(pt.x + pt.nx * 10 - pt.tx * 5, pt.y + pt.ny * 10 - pt.ty * 5);
          ctx.stroke();
        }
      }

      // Zone boundary label badge
      const midPt = pointAtProgress(pts, (zone.start + zone.end) * 0.5);
      const side = zone.labelSide || 1;
      const labelOffset = (lvl.tubeRadius + 38) * side;
      const lx = midPt.x + midPt.nx * labelOffset;
      const ly = midPt.y + midPt.ny * labelOffset;
      const labelText = zone.type === "high" ? "HIGH FRICTION" : "ZERO FRICTION";

      ctx.font = "bold 9.5px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const textW = ctx.measureText(labelText).width + 12;
      ctx.fillStyle = "rgba(247, 236, 213, 0.88)";
      ctx.strokeStyle = zone.type === "high" ? "rgba(154, 52, 18, 0.45)" : "rgba(15, 118, 110, 0.45)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(lx - textW / 2, ly - 9, textW, 18, 5);
      } else {
        ctx.rect(lx - textW / 2, ly - 9, textW, 18);
      }
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = zone.type === "high" ? "#9a3412" : "#0f766e";
      ctx.fillText(labelText, lx, ly + 0.5);
    }

    // Subtle centerline calligraphy guide
    ctx.setLineDash([6, 8]);
    strokeSpineSubpath(pts, 0, 1);
    ctx.strokeStyle = "rgba(109, 79, 56, 0.25)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.restore();
  }

  function drawQuadrupoleStations(lvl, time) {
    const isNS = state.fieldMode === "NS";
    const pulse = 0.65 + 0.35 * Math.sin(time * 5.2);

    for (const q of lvl.quadrupoles) {
      const r = lvl.tubeRadius + 16;
      const poles = [
        { key: "N", x: q.x, y: q.y - r, axis: "NS" },
        { key: "S", x: q.x, y: q.y + r, axis: "NS" },
        { key: "E", x: q.x + r, y: q.y, axis: "EW" },
        { key: "W", x: q.x - r, y: q.y, axis: "EW" }
      ];

      ctx.save();

      // Hyperbolic quadrupole flux curves between adjacent N/E/S/W poles
      ctx.strokeStyle = isNS
        ? `rgba(245, 158, 11, ${0.26 * pulse})`
        : `rgba(56, 189, 248, ${0.26 * pulse})`;
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 4]);
      const quadOffsets = [
        [1, -1],
        [1, 1],
        [-1, 1],
        [-1, -1]
      ];
      for (const [sx, sy] of quadOffsets) {
        ctx.beginPath();
        ctx.moveTo(q.x + sx * 8, q.y + sy * (r - 12));
        ctx.quadraticCurveTo(q.x + sx * 10, q.y + sy * 10, q.x + sx * (r - 12), q.y + sy * 8);
        ctx.stroke();
      }

      // Central axis flux line across active pole pair
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (isNS) {
        ctx.moveTo(q.x, q.y - r + 10);
        ctx.lineTo(q.x, q.y + r - 10);
      } else {
        ctx.moveTo(q.x - r + 10, q.y);
        ctx.lineTo(q.x + r - 10, q.y);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw each of the 4 poles (N, S, E, W)
      for (const pole of poles) {
        const active = pole.axis === state.fieldMode;
        if (active) {
          ctx.shadowColor = isNS ? "#f59e0b" : "#38bdf8";
          ctx.shadowBlur = 12 * pulse;
        } else {
          ctx.shadowBlur = 0;
        }

        ctx.beginPath();
        ctx.arc(pole.x, pole.y, active ? 10.5 : 8.5, 0, Math.PI * 2);
        ctx.fillStyle = active ? (isNS ? "#d97706" : "#0284c7") : "#4b3526";
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = active ? "#fff7ed" : "#8c6b4f";
        ctx.stroke();

        ctx.shadowBlur = 0;
        ctx.fillStyle = active ? "#ffffff" : "#d9c5a3";
        ctx.font = "bold 9px 'Segoe UI', sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(pole.key, pole.x, pole.y + 0.5);
      }

      ctx.restore();
    }
  }

  function drawInkSpills(lvl, time) {
    for (const spill of lvl.inkSpills) {
      ctx.save();
      const wobble = 1 + 0.03 * Math.sin(time * 3 + spill.x);

      // Outer ink stain halo
      ctx.fillStyle = "rgba(28, 17, 11, 0.25)";
      ctx.beginPath();
      ctx.arc(spill.x, spill.y, spill.radius * 1.25 * wobble, 0, Math.PI * 2);
      ctx.fill();

      // Main glossy ink blotch + organic lobes
      ctx.fillStyle = "#160e09";
      ctx.beginPath();
      ctx.arc(spill.x, spill.y, spill.radius * 0.92, 0, Math.PI * 2);
      ctx.fill();

      for (const lobe of spill.lobes) {
        ctx.beginPath();
        ctx.arc(spill.x + lobe.ox, spill.y + lobe.oy, lobe.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Subtle glossy ink highlight
      ctx.fillStyle = "rgba(255, 245, 224, 0.22)";
      ctx.beginPath();
      ctx.arc(spill.x - spill.radius * 0.28, spill.y - spill.radius * 0.28, spill.radius * 0.24, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }

  function drawStartAndGoal(lvl, time) {
    // Start Emitter Ring
    ctx.save();
    ctx.beginPath();
    ctx.arc(lvl.startPt.x, lvl.startPt.y, 16, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
    ctx.fill();
    ctx.strokeStyle = "#0284c7";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = "#4a3222";
    ctx.font = "bold 10px Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillText("START", lvl.startPt.x, lvl.startPt.y - lvl.tubeRadius - 10);

    // Goal: Inkstone Collection Vessel
    const gx = lvl.goalPt.x;
    const gy = lvl.goalPt.y;
    const rot = time * 1.6;

    ctx.translate(gx, gy);
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, Math.PI * 2);
    ctx.fillStyle = "#261810";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#d97706";
    ctx.stroke();

    // Swirling ink vortex inside vessel
    ctx.rotate(rot);
    for (let i = 0; i < 3; i++) {
      ctx.rotate((Math.PI * 2) / 3);
      ctx.strokeStyle = i % 2 === 0 ? "#38bdf8" : "#c084fc";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0.2, Math.PI * 0.85);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    ctx.fillStyle = "#a32b20";
    ctx.font = "bold 10px Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillText("INK VESSEL", gx, gy - lvl.tubeRadius - 10);
    ctx.restore();
  }

  function drawIonAndLocalField(lvl, time) {
    const ix = state.ion.x;
    const iy = state.ion.y;
    const isNS = state.fieldMode === "NS";

    // Draw ion particle trail
    for (let i = 0; i < state.ion.trail.length; i++) {
      const t = state.ion.trail[i];
      const alpha = Math.max(0, t.life * 0.48);
      const r = lvl.ionRadius * (0.35 + 0.55 * t.life);
      ctx.beginPath();
      ctx.arc(t.x, t.y, r, 0, Math.PI * 2);
      ctx.fillStyle = isNS
        ? `rgba(167, 139, 250, ${alpha})`
        : `rgba(56, 189, 248, ${alpha})`;
      ctx.fill();
    }

    // Field-switch ripple wave
    if (state.fieldPulse > 0) {
      const rippleR = 16 + (1 - state.fieldPulse) * 44;
      ctx.save();
      ctx.beginPath();
      ctx.arc(ix, iy, rippleR, 0, Math.PI * 2);
      ctx.strokeStyle = isNS
        ? `rgba(245, 158, 11, ${state.fieldPulse * 0.85})`
        : `rgba(56, 189, 248, ${state.fieldPulse * 0.85})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }

    // Dynamic 4-pole compass ring orbiting the ion
    ctx.save();
    const ringR = 24;
    if (state.nearWall && state.status === "playing") {
      ctx.strokeStyle = "rgba(220, 38, 38, 0.85)";
      ctx.lineWidth = 2.6;
    } else {
      ctx.strokeStyle = state.fieldMatched
        ? "rgba(34, 197, 94, 0.48)"
        : "rgba(239, 68, 68, 0.75)";
      ctx.lineWidth = state.fieldMatched ? 1.5 : 2.2;
    }
    ctx.beginPath();
    ctx.arc(ix, iy, ringR, 0, Math.PI * 2);
    ctx.stroke();

    const localPoles = [
      { label: "N", dx: 0, dy: -ringR, axis: "NS" },
      { label: "S", dx: 0, dy: ringR, axis: "NS" },
      { label: "E", dx: ringR, dy: 0, axis: "EW" },
      { label: "W", dx: -ringR, dy: 0, axis: "EW" }
    ];

    for (const lp of localPoles) {
      const active = lp.axis === state.fieldMode;
      ctx.beginPath();
      ctx.arc(ix + lp.dx, iy + lp.dy, active ? 6.5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = active ? (isNS ? "#f59e0b" : "#0284c7") : "rgba(74, 50, 34, 0.45)";
      ctx.fill();
      if (active) {
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 7.5px 'Segoe UI', sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(lp.label, ix + lp.dx, iy + lp.dy + 0.5);
      }
    }

    // Mismatch hint label near ion
    if (!state.fieldMatched && state.status === "playing") {
      ctx.font = "bold 10px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = "#b91c1c";
      ctx.fillText(`SWITCH TO ${state.currentSegmentPreferred === "NS" ? "N–S" : "E–W"}!`, ix, iy - 36);
    }

    // Glowing Ion Core
    const pulse = 1 + 0.08 * Math.sin(time * 9);
    const ionGrad = ctx.createRadialGradient(ix - 2, iy - 2, 1, ix, iy, lvl.ionRadius * 1.9);
    ionGrad.addColorStop(0, "#ffffff");
    ionGrad.addColorStop(0.4, "#7dd3fc");
    ionGrad.addColorStop(0.75, "#8b5cf6");
    ionGrad.addColorStop(1, "rgba(139, 92, 246, 0)");

    ctx.fillStyle = ionGrad;
    ctx.beginPath();
    ctx.arc(ix, iy, lvl.ionRadius * 1.9 * pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(ix, iy, lvl.ionRadius * 0.72, 0, Math.PI * 2);
    ctx.fillStyle = "#e0f2fe";
    ctx.fill();
    ctx.restore();
  }

  function drawParticles() {
    for (const p of state.particles) {
      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function renderFrame(timeSec) {
    const lvl = compiledLevels[state.currentLevelId];
    const backdrop = getParchmentBackdrop(lvl.id);

    ctx.clearRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    ctx.save();
    if (state.shakeTime > 0) {
      const mag = state.shakeTime * 18;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }
    ctx.drawImage(backdrop, 0, 0);

    drawTubePath(lvl, timeSec);
    drawQuadrupoleStations(lvl, timeSec);
    drawInkSpills(lvl, timeSec);
    drawStartAndGoal(lvl, timeSec);
    if (state.status !== "splashing" && state.status !== "failed") {
      drawIonAndLocalField(lvl, timeSec);
    }
    drawParticles();
    ctx.restore();
  }

  // --------------------------------------------------------------------------
  // 10. MAIN ANIMATION LOOP
  // --------------------------------------------------------------------------
  function gameLoop(nowMs) {
    const rawDt = (nowMs - state.lastFrameMs) / 1000;
    state.lastFrameMs = nowMs;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.033);

    if (state.fieldPulse > 0) {
      state.fieldPulse = Math.max(0, state.fieldPulse - dt * 2.8);
    }
    if (state.shakeTime > 0) {
      state.shakeTime = Math.max(0, state.shakeTime - dt);
    }

    if (state.status === "playing") {
      state.elapsedSeconds += dt;
      updateIonPhysics(dt);
      detectCollisions();
      updateHud();
    }

    updateParticles(dt);
    renderFrame(nowMs / 1000);

    if (state.activeScreen === "game") {
      state.rafId = requestAnimationFrame(gameLoop);
    } else {
      state.rafId = null;
    }
  }

  // --------------------------------------------------------------------------
  // 11. EVENT LISTENERS (KEYBOARD, MOUSE, TOUCH, UI BUTTONS)
  // --------------------------------------------------------------------------
  function handleKeyDown(e) {
    if (state.activeScreen !== "game") return;

    const code = e.code;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"].includes(code)) {
      e.preventDefault();
    }

    if (e.repeat && (code === "Space" || code === "KeyP" || code === "KeyR")) {
      return;
    }

    switch (code) {
      case "ArrowLeft":
        state.input.left = true;
        break;
      case "ArrowRight":
        state.input.right = true;
        break;
      case "ArrowUp":
        state.input.up = true;
        break;
      case "ArrowDown":
        state.input.down = true;
        break;
      case "Space":
        switchQuadrupoleField();
        break;
      case "KeyP":
        togglePause();
        break;
      case "KeyR":
        sound.playClick();
        restartCurrentLevel();
        break;
      default:
        break;
    }
  }

  function handleKeyUp(e) {
    switch (e.code) {
      case "ArrowLeft":
        state.input.left = false;
        break;
      case "ArrowRight":
        state.input.right = false;
        break;
      case "ArrowUp":
        state.input.up = false;
        break;
      case "ArrowDown":
        state.input.down = false;
        break;
      default:
        break;
    }
  }

  function bindDpadControls() {
    ui.dpadButtons.forEach((btn) => {
      const dir = btn.dataset.dir;
      const setDir = (active) => {
        state.input[dir] = active;
        btn.classList.toggle("is-active", active);
      };

      btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        sound.ensureContext();
        setDir(true);
      });

      ["pointerup", "pointerleave", "pointercancel"].forEach((evt) => {
        btn.addEventListener(evt, () => setDir(false));
      });
    });
  }

  function bindUIEvents() {
    // Menu & navigation
    ui.btnPlay.addEventListener("click", () => {
      sound.playClick();
      showScreen("levels");
    });

    ui.btnHowTo.addEventListener("click", () => {
      sound.playClick();
      showScreen("howto");
    });

    ui.btnHowToLevels.addEventListener("click", () => {
      sound.playClick();
      showScreen("levels");
    });

    ui.btnHowToBack.addEventListener("click", () => {
      sound.playClick();
      showScreen("menu");
    });

    ui.btnLevelsBack.addEventListener("click", () => {
      sound.playClick();
      showScreen("menu");
    });

    ui.btnStartLvl1.addEventListener("click", () => {
      sound.playClick();
      startLevel(1, false);
    });

    ui.btnStartLvl2.addEventListener("click", () => {
      sound.playClick();
      startLevel(2, false);
    });

    // Sound buttons
    ui.btnSoundMenu.addEventListener("click", toggleSound);
    ui.btnSoundGame.addEventListener("click", toggleSound);

    // Gameplay HUD & controls
    ui.btnSwitchField.addEventListener("click", switchQuadrupoleField);
    ui.btnPause.addEventListener("click", () => {
      sound.playClick();
      togglePause();
    });
    ui.btnRestart.addEventListener("click", () => {
      sound.playClick();
      restartCurrentLevel();
    });
    ui.btnMenuGame.addEventListener("click", () => {
      sound.playClick();
      showScreen("menu");
    });
    ui.btnHelpGame.addEventListener("click", () => {
      sound.playClick();
      if (state.status === "playing" || state.status === "paused") {
        clearInputs();
        state.status = "tutorial";
        hideAllOverlays();
        overlays.tutorial.hidden = false;
      }
    });

    // Overlays
    ui.btnTutorialStart.addEventListener("click", () => {
      sound.playClick();
      overlays.tutorial.hidden = true;
      state.status = "playing";
      state.lastFrameMs = performance.now();
    });

    ui.btnResume.addEventListener("click", () => {
      sound.playClick();
      togglePause();
    });

    ui.btnPauseRestart.addEventListener("click", () => {
      sound.playClick();
      restartCurrentLevel();
    });

    ui.btnPauseMenu.addEventListener("click", () => {
      sound.playClick();
      showScreen("menu");
    });

    ui.btnRetry.addEventListener("click", () => {
      sound.playClick();
      retryCurrentLevel();
    });

    ui.btnFailRestart.addEventListener("click", () => {
      sound.playClick();
      restartCurrentLevel();
    });

    ui.btnFailMenu.addEventListener("click", () => {
      sound.playClick();
      showScreen("menu");
    });

    ui.btnContinueLvl2.addEventListener("click", () => {
      sound.playClick();
      startLevel(2, false);
    });

    ui.btnLvl1Replay.addEventListener("click", () => {
      sound.playClick();
      startLevel(1, false);
    });

    ui.btnLvl1Menu.addEventListener("click", () => {
      sound.playClick();
      showScreen("menu");
    });

    ui.btnFinalReplay.addEventListener("click", () => {
      sound.playClick();
      startLevel(2, false);
    });

    ui.btnFinalLevels.addEventListener("click", () => {
      sound.playClick();
      showScreen("levels");
    });

    ui.btnFinalMenu.addEventListener("click", () => {
      sound.playClick();
      showScreen("menu");
    });

    // Global listeners
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", clearInputs);
    window.addEventListener("resize", () => {
      if (state.activeScreen === "game") {
        resizeCanvas();
      }
    });

    bindDpadControls();
  }

  // --------------------------------------------------------------------------
  // 12. INITIALIZATION
  // --------------------------------------------------------------------------
  function init() {
    bindUIEvents();
    syncSoundButtons();
    updateCompletionBadges();
    showScreen("menu");
  }

  init();
})();
