(() => {
'use strict';

const canvas = document.getElementById('dinoCanvas');
if (!canvas) return;

const ctx = canvas.getContext('2d');
const W = canvas.width;
const H = canvas.height;
const GROUND = H - 30;
const BEST_KEY = 'amg_dino_runner_best';
const GRAVITY = 0.6;
const JUMP = -11;
const SPEED_UP = 0.0025;
const MAX_SPEED = 14;

const $ = (id) => document.getElementById(id);
const scoreNode = $('dinoScore');
const bestNode = $('dinoBest');
const speedNode = $('dinoSpeed');
const messageNode = $('dinoMessage');
const soundButton = $('dinoSound');
const jumpButton = $('dinoJump');

function loadBest() {
  try {
    const value = Number(localStorage.getItem(BEST_KEY));
    return Number.isFinite(value) ? Math.max(0, value) : 0;
  } catch (_) {
    return 0;
  }
}

function saveBest(value) {
  try { localStorage.setItem(BEST_KEY, String(value)); } catch (_) {}
}

let best = loadBest();
let dino;
let cacti;
let clouds;
let speed;
let baseSpeed = 6;
let distance;
let nextGap;
let state;
let frame;
let paused = false;
let last = 0;
let accumulator = 0;
let difficulty = 'medium';

function playSound(name) {
  const sounds = window.AMGGameSounds;
  if (sounds && typeof sounds[name] === 'function') sounds[name]();
}

function score() {
  return Math.floor(distance / 10);
}

function syncHud() {
  if (scoreNode) scoreNode.textContent = String(score()).padStart(5, '0');
  if (bestNode) bestNode.textContent = String(best).padStart(5, '0');
  if (speedNode) speedNode.textContent = 'SPEED ' + (speed / baseSpeed).toFixed(1) + '×';
}

function setMessage(text) {
  if (messageNode) messageNode.textContent = text;
}

function reset() {
  dino = { x: 50, y: GROUND, vy: 0, w: 40, h: 44 };
  cacti = [];
  clouds = [{ x: 200, y: 50 }, { x: 480, y: 30 }];
  speed = baseSpeed;
  distance = 0;
  nextGap = 60;
  frame = 0;
  state = 'ready';
  syncHud();
  setMessage('Ready when you are. Press JUMP, tap the game or press Space to start.');
}

function jump() {
  if (paused) return;
  if (state === 'over') {
    reset();
    state = 'play';
  } else if (state === 'ready') {
    state = 'play';
  }

  if (dino.y >= GROUND - 0.1) {
    dino.vy = JUMP;
    playSound('move');
    setMessage('Keep going! Avoid the cacti.');
  }
}

function update() {
  frame += 1;
  if (paused || state !== 'play') return;

  speed = Math.min(MAX_SPEED, speed + SPEED_UP);
  distance += speed;

  dino.vy += GRAVITY;
  dino.y = Math.min(GROUND, dino.y + dino.vy);
  if (dino.y === GROUND) dino.vy = 0;

  nextGap -= 1;
  if (nextGap <= 0) {
    const count = 1 + Math.floor(Math.random() * (speed > 9 ? 3 : 2));
    const tall = Math.random() < 0.5;
    cacti.push({ x: W, w: count * 16, h: tall ? 46 : 32 });
    nextGap = 45 + Math.random() * 70 + 300 / speed;
  }

  cacti.forEach((cactus) => { cactus.x -= speed; });
  cacti = cacti.filter((cactus) => cactus.x + cactus.w > 0);

  clouds.forEach((cloud) => {
    cloud.x -= speed * 0.2;
    if (cloud.x < -60) {
      cloud.x = W + Math.random() * 100;
      cloud.y = 20 + Math.random() * 50;
    }
  });

  const hitbox = {
    x: dino.x + 6,
    y: dino.y - dino.h + 6,
    w: dino.w - 14,
    h: dino.h - 8
  };

  for (const cactus of cacti) {
    if (
      hitbox.x < cactus.x + cactus.w - 3 &&
      hitbox.x + hitbox.w > cactus.x + 3 &&
      hitbox.y + hitbox.h > GROUND - cactus.h
    ) {
      state = 'over';
      frame = 0;
      const currentScore = score();
      if (currentScore > best) {
        best = currentScore;
        saveBest(best);
      }
      playSound('lose');
      setMessage('Run over. Press JUMP, tap the game or press Space to try again.');
      syncHud();
      break;
    }
  }

  if (frame % 4 === 0) syncHud();
}

function drawDino() {
  const x = dino.x;
  const y = dino.y - dino.h;
  const running = state === 'play' && dino.y === GROUND ? Math.floor(frame / 6) % 2 : -1;

  ctx.fillStyle = '#535353';
  ctx.fillRect(x + 18, y, 22, 16);
  ctx.fillRect(x + 6, y + 14, 24, 20);
  ctx.fillRect(x, y + 16, 8, 8);
  ctx.fillRect(x + 28, y + 20, 6, 4);
  ctx.fillRect(x + 10, y + 34, 6, running === 0 ? 6 : 10);
  ctx.fillRect(x + 22, y + 34, 6, running === 1 ? 6 : 10);
  ctx.fillStyle = '#fff';
  ctx.fillRect(x + 24, y + 4, 4, 4);
}

function drawCactus(cactus) {
  ctx.fillStyle = '#535353';
  for (let i = 0; i < cactus.w / 16; i += 1) {
    const x = cactus.x + i * 16;
    ctx.fillRect(x + 5, GROUND - cactus.h, 6, cactus.h);
    ctx.fillRect(x, GROUND - cactus.h * 0.65, 4, cactus.h * 0.3);
    ctx.fillRect(x, GROUND - cactus.h * 0.4, 6, 3);
    ctx.fillRect(x + 12, GROUND - cactus.h * 0.8, 4, cactus.h * 0.35);
    ctx.fillRect(x + 10, GROUND - cactus.h * 0.5, 6, 3);
  }
}

function draw() {
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#f4f1ea';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#d8d4ca';
  clouds.forEach((cloud) => {
    ctx.fillRect(cloud.x, cloud.y, 46, 10);
    ctx.fillRect(cloud.x + 10, cloud.y - 8, 24, 10);
  });

  ctx.fillStyle = '#535353';
  ctx.fillRect(0, GROUND, W, 2);
  for (let i = 0; i < 12; i += 1) {
    const pebbleX = ((i * 67 - distance) % W + W) % W;
    ctx.fillRect(pebbleX, GROUND + 8 + (i % 3) * 5, 3 + (i % 4), 2);
  }

  cacti.forEach(drawCactus);
  drawDino();

  ctx.fillStyle = '#535353';
  ctx.font = '700 16px ui-monospace, Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('HI ' + String(best).padStart(5, '0') + '  ' + String(score()).padStart(5, '0'), W - 12, 24);

  ctx.textAlign = 'center';
  if (state === 'ready') {
    ctx.font = '700 18px system-ui, sans-serif';
    ctx.fillText('Press JUMP or Space to start', W / 2, 80);
  } else if (state === 'over') {
    ctx.font = '900 26px system-ui, sans-serif';
    ctx.fillText('G A M E   O V E R', W / 2, 76);
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.fillText('Press JUMP or Space to restart', W / 2, 104);
  }
}

function loop(time) {
  accumulator += Math.min(100, time - (last || time));
  last = time;
  const step = 1000 / 60;
  while (accumulator >= step) {
    update();
    accumulator -= step;
  }
  draw();
  window.requestAnimationFrame(loop);
}

function setDifficulty(value) {
  difficulty = ['easy', 'medium', 'hard', 'challenging'].includes(value) ? value : 'medium';
  const speeds = { easy: 4.8, medium: 6, hard: 7.2, challenging: 8.4 };
  baseSpeed = speeds[difficulty];
  if (state !== 'play') speed = baseSpeed;
  syncHud();
}

canvas.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  jump();
}, { passive: false });

document.addEventListener('keydown', (event) => {
  if (event.key !== ' ' && event.key !== 'ArrowUp') return;
  const target = event.target;
  if (target && /INPUT|TEXTAREA|SELECT|BUTTON/.test(target.tagName)) return;
  event.preventDefault();
  if (!event.repeat) jump();
});

if (jumpButton) jumpButton.addEventListener('click', jump);

$('dinoRestart').addEventListener('click', () => {
  if (paused) return;
  reset();
  canvas.focus({ preventScroll: true });
});

soundButton.addEventListener('click', () => {
  const sounds = window.AMGGameSounds;
  const enabled = sounds ? sounds.toggle() : false;
  soundButton.textContent = enabled ? 'Sound: On' : 'Sound: Off';
});

if (window.AMGGameSounds && soundButton) {
  soundButton.textContent = window.AMGGameSounds.isEnabled() ? 'Sound: On' : 'Sound: Off';
}

document.addEventListener('amg:game-pause', () => { paused = true; });
document.addEventListener('amg:game-resume', () => { paused = false; last = 0; });
document.addEventListener('amg:game-difficulty', (event) => {
  setDifficulty(event.detail && event.detail.difficulty);
});

setDifficulty(difficulty);
reset();
window.requestAnimationFrame(loop);
})();