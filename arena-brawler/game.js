const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

const hudHealth = document.getElementById("hudHealth");
const hudCells = document.getElementById("hudCells");
const hudSuper = document.getElementById("hudSuper");
const statusText = document.getElementById("statusText");

const joystickPad = document.getElementById("joystickPad");
const joystickKnob = document.getElementById("joystickKnob");
const shootButton = document.getElementById("shootButton");
const superButton = document.getElementById("superButton");

const WORLD = { width: canvas.width, height: canvas.height };
const MATCH_LENGTH = 120;
const WIN_SCORE = 10;

const COLORS = {
  blue: "#59d5ff",
  blueDark: "#1c6f94",
  red: "#ff6f86",
  redDark: "#8c2e43",
  gold: "#ffd166",
  sand: "#b18a50",
  wall: "#203345",
  wallEdge: "#38536d",
  bg1: "#0f2334",
  bg2: "#102a42",
  grid: "rgba(255,255,255,0.04)",
  healthBack: "rgba(255,255,255,0.14)",
  shadow: "rgba(0,0,0,0.28)",
  text: "#ecf6ff",
  muted: "#95afc3",
  pickup: "#7fffd4",
};

const walls = [
  { x: 270, y: 92, w: 140, h: 42 },
  { x: 550, y: 92, w: 140, h: 42 },
  { x: 410, y: 208, w: 140, h: 124 },
  { x: 270, y: 406, w: 140, h: 42 },
  { x: 550, y: 406, w: 140, h: 42 },
  { x: 136, y: 232, w: 78, h: 76 },
  { x: 746, y: 232, w: 78, h: 76 },
];

const spawnPoints = {
  blue: [
    { x: 124, y: 136 },
    { x: 128, y: 270 },
    { x: 124, y: 404 },
  ],
  red: [
    { x: 836, y: 136 },
    { x: 832, y: 270 },
    { x: 836, y: 404 },
  ],
};

const kits = {
  spark: {
    baseMaxHealth: 1650,
    speed: 190,
    baseReload: 0.34,
    baseDamage: 220,
    projectileSpeed: 560,
    projectileLife: 0.86,
    pelletCount: 1,
    spread: 0.02,
    radius: 16,
    rangeBias: 0.92,
  },
  guard: {
    baseMaxHealth: 2450,
    speed: 148,
    baseReload: 0.74,
    baseDamage: 420,
    projectileSpeed: 480,
    projectileLife: 0.82,
    pelletCount: 1,
    spread: 0.03,
    radius: 19,
    rangeBias: 0.82,
  },
  twin: {
    baseMaxHealth: 1800,
    speed: 174,
    baseReload: 0.56,
    baseDamage: 175,
    projectileSpeed: 515,
    projectileLife: 0.92,
    pelletCount: 2,
    spread: 0.14,
    radius: 15,
    rangeBias: 0.95,
  },
};

const rosters = {
  blue: [
    { name: "Nova", kit: "spark", isPlayer: true },
    { name: "Rune", kit: "guard", isPlayer: false },
    { name: "Kite", kit: "twin", isPlayer: false },
  ],
  red: [
    { name: "Ember", kit: "spark", isPlayer: false },
    { name: "Rook", kit: "guard", isPlayer: false },
    { name: "Vex", kit: "twin", isPlayer: false },
  ],
};

const state = {
  brawlers: [],
  projectiles: [],
  cells: [],
  effects: [],
  score: { blue: 0, red: 0 },
  timeLeft: MATCH_LENGTH,
  over: false,
  winner: null,
  cellSpawnTimer: 1.4,
};

const input = {
  keys: new Set(),
  mouseX: WORLD.width * 0.5,
  mouseY: WORLD.height * 0.5,
  shooting: false,
  superHeld: false,
  superPressed: false,
  touchMode: window.matchMedia("(hover: none), (pointer: coarse)").matches,
  touchMoveX: 0,
  touchMoveY: 0,
  touchShooting: false,
};

let player = null;
let lastTime = performance.now();

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function angleDiff(a, b) {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function rand(min, max) {
  return Math.random() * (max - min) + min;
}

function normalized(x, y) {
  const len = Math.hypot(x, y);
  if (!len) {
    return { x: 0, y: 0, len: 0 };
  }
  return { x: x / len, y: y / len, len };
}

function maxHealth(unit) {
  return unit.baseMaxHealth + unit.cells * 155;
}

function shotDamage(unit) {
  return unit.baseDamage + unit.cells * 26;
}

function attackRange(unit) {
  return unit.projectileSpeed * unit.projectileLife * unit.rangeBias;
}

function circleRectCollision(x, y, r, rect) {
  const nearestX = clamp(x, rect.x, rect.x + rect.w);
  const nearestY = clamp(y, rect.y, rect.y + rect.h);
  const dx = x - nearestX;
  const dy = y - nearestY;
  return dx * dx + dy * dy < r * r;
}

function pointInExpandedRect(x, y, rect, padding) {
  return (
    x >= rect.x - padding &&
    x <= rect.x + rect.w + padding &&
    y >= rect.y - padding &&
    y <= rect.y + rect.h + padding
  );
}

function isBlocked(x, y, radius) {
  if (
    x - radius < 0 ||
    x + radius > WORLD.width ||
    y - radius < 0 ||
    y + radius > WORLD.height
  ) {
    return true;
  }

  return walls.some((wall) => circleRectCollision(x, y, radius, wall));
}

function lineBlocked(x1, y1, x2, y2, padding = 10) {
  const steps = 22;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const px = lerp(x1, x2, t);
    const py = lerp(y1, y2, t);
    if (walls.some((wall) => pointInExpandedRect(px, py, wall, padding))) {
      return true;
    }
  }
  return false;
}

function createBrawler(team, slot, config) {
  const kit = kits[config.kit];
  const spawn = spawnPoints[team][slot];

  return {
    id: `${team}-${slot}`,
    team,
    name: config.name,
    isPlayer: config.isPlayer,
    x: spawn.x,
    y: spawn.y,
    vx: 0,
    vy: 0,
    radius: kit.radius,
    baseMaxHealth: kit.baseMaxHealth,
    health: kit.baseMaxHealth,
    speed: kit.speed,
    baseReload: kit.baseReload,
    attackCooldown: rand(0.05, 0.2),
    baseDamage: kit.baseDamage,
    projectileSpeed: kit.projectileSpeed,
    projectileLife: kit.projectileLife,
    pelletCount: kit.pelletCount,
    spread: kit.spread,
    rangeBias: kit.rangeBias,
    cells: 0,
    kills: 0,
    deaths: 0,
    aimAngle: team === "blue" ? 0 : Math.PI,
    superCharge: 0,
    superTime: 0,
    superVx: 0,
    superVy: 0,
    invuln: 1.1,
    alive: true,
    respawnTimer: 0,
    aiSeed: Math.random() * Math.PI * 2,
  };
}

function resetGame() {
  state.brawlers = [];
  state.projectiles = [];
  state.cells = [];
  state.effects = [];
  state.score.blue = 0;
  state.score.red = 0;
  state.timeLeft = MATCH_LENGTH;
  state.over = false;
  state.winner = null;
  state.cellSpawnTimer = 1.4;
  input.keys.clear();
  input.shooting = false;
  input.touchShooting = false;
  input.superPressed = false;
  input.superHeld = false;
  input.touchMoveX = 0;
  input.touchMoveY = 0;
  resetTouchJoystick();

  Object.entries(rosters).forEach(([team, teamRoster]) => {
    teamRoster.forEach((config, slot) => {
      const unit = createBrawler(team, slot, config);
      state.brawlers.push(unit);
      if (config.isPlayer) {
        player = unit;
      }
    });
  });

  for (let i = 0; i < 4; i += 1) {
    spawnCell();
  }

  updateHud();
}

function spawnCell(x, y) {
  let tries = 0;
  let cellX = x ?? rand(110, WORLD.width - 110);
  let cellY = y ?? rand(90, WORLD.height - 90);

  while ((isBlocked(cellX, cellY, 14) || isInsideSpawnLane(cellX, cellY)) && tries < 30) {
    cellX = rand(110, WORLD.width - 110);
    cellY = rand(90, WORLD.height - 90);
    tries += 1;
  }

  state.cells.push({
    x: cellX,
    y: cellY,
    radius: 10,
    bob: Math.random() * Math.PI * 2,
  });
}

function isInsideSpawnLane(x, y) {
  return (
    (x < 120 && y > 80 && y < WORLD.height - 80) ||
    (x > WORLD.width - 120 && y > 80 && y < WORLD.height - 80)
  );
}

function addEffect(effect) {
  effect.maxLife = effect.life;
  state.effects.push(effect);
}

function updateEffects(dt) {
  state.effects = state.effects.filter((effect) => {
    effect.life -= dt;
    effect.age += dt;
    return effect.life > 0;
  });
}

function awardSuper(unit, amount) {
  unit.superCharge = clamp(unit.superCharge + amount, 0, 100);
}

function damageUnit(target, amount, source) {
  if (!target.alive || target.invuln > 0) {
    return;
  }

  target.health -= amount;
  addEffect({
    type: "flash",
    x: target.x,
    y: target.y,
    radius: target.radius + 10,
    life: 0.16,
    age: 0,
    color: target.team === "blue" ? COLORS.blue : COLORS.red,
  });

  if (source) {
    awardSuper(source, amount * 0.045);
  }
  awardSuper(target, amount * 0.018);

  if (target.health <= 0) {
    knockout(target, source);
  }
}

function knockout(target, source) {
  target.alive = false;
  target.respawnTimer = 2.6;
  target.deaths += 1;
  target.health = 0;
  target.superTime = 0;
  target.vx = 0;
  target.vy = 0;

  const dropCount = clamp(1 + Math.floor(target.cells * 0.65), 1, 5);
  for (let i = 0; i < dropCount; i += 1) {
    const angle = (Math.PI * 2 * i) / dropCount + Math.random() * 0.4;
    spawnCell(target.x + Math.cos(angle) * 28, target.y + Math.sin(angle) * 28);
  }
  target.cells = Math.floor(target.cells * 0.25);

  addEffect({
    type: "ring",
    x: target.x,
    y: target.y,
    radius: 12,
    maxRadius: 72,
    life: 0.42,
    age: 0,
    color: source ? (source.team === "blue" ? COLORS.blue : COLORS.red) : COLORS.gold,
  });

  if (source) {
    source.kills += 1;
    awardSuper(source, 24);
    state.score[source.team] += 1;
  }

  if (state.score.blue >= WIN_SCORE || state.score.red >= WIN_SCORE) {
    endMatch();
  }
}

function respawn(unit) {
  const spawn = spawnPoints[unit.team][unit.team === "blue" ? unit.deaths % 3 : (unit.deaths + 1) % 3];
  unit.x = spawn.x + rand(-10, 10);
  unit.y = spawn.y + rand(-14, 14);
  unit.vx = 0;
  unit.vy = 0;
  unit.health = maxHealth(unit);
  unit.alive = true;
  unit.invuln = 1.2;
  unit.superTime = 0;
}

function fireProjectile(unit, angle) {
  const spreadStart = -((unit.pelletCount - 1) * unit.spread) * 0.5;

  for (let i = 0; i < unit.pelletCount; i += 1) {
    const shotAngle = angle + spreadStart + i * unit.spread;
    state.projectiles.push({
      x: unit.x + Math.cos(shotAngle) * (unit.radius + 8),
      y: unit.y + Math.sin(shotAngle) * (unit.radius + 8),
      vx: Math.cos(shotAngle) * unit.projectileSpeed,
      vy: Math.sin(shotAngle) * unit.projectileSpeed,
      team: unit.team,
      ownerId: unit.id,
      damage: shotDamage(unit),
      radius: 5,
      life: unit.projectileLife,
      color: unit.team === "blue" ? COLORS.blue : COLORS.red,
    });
  }

  addEffect({
    type: "muzzle",
    x: unit.x + Math.cos(angle) * (unit.radius + 14),
    y: unit.y + Math.sin(angle) * (unit.radius + 14),
    radius: 18,
    life: 0.1,
    age: 0,
    color: unit.team === "blue" ? COLORS.blue : COLORS.red,
  });
}

function useSuper(unit, angle) {
  if (unit.superCharge < 100 || !unit.alive) {
    return false;
  }

  unit.superCharge = 0;
  unit.superTime = 0.18;
  unit.invuln = Math.max(unit.invuln, 0.22);
  unit.superVx = Math.cos(angle) * unit.speed * 3.6;
  unit.superVy = Math.sin(angle) * unit.speed * 3.6;

  addEffect({
    type: "ring",
    x: unit.x,
    y: unit.y,
    radius: 10,
    maxRadius: 40,
    life: 0.22,
    age: 0,
    color: COLORS.gold,
  });
  return true;
}

function finishSuper(unit) {
  addEffect({
    type: "ring",
    x: unit.x,
    y: unit.y,
    radius: 18,
    maxRadius: 90,
    life: 0.28,
    age: 0,
    color: COLORS.gold,
  });

  state.brawlers.forEach((enemy) => {
    if (!enemy.alive || enemy.team === unit.team) {
      return;
    }
    const dx = enemy.x - unit.x;
    const dy = enemy.y - unit.y;
    const distance = Math.hypot(dx, dy);
    if (distance < 94 + enemy.radius) {
      damageUnit(enemy, 360 + unit.cells * 18, unit);
      const push = normalized(dx, dy);
      if (!isBlocked(enemy.x + push.x * 10, enemy.y + push.y * 10, enemy.radius)) {
        enemy.x += push.x * 10;
        enemy.y += push.y * 10;
      }
    }
  });
}

function updateProjectiles(dt) {
  state.projectiles = state.projectiles.filter((projectile) => {
    projectile.life -= dt;
    if (projectile.life <= 0) {
      return false;
    }

    projectile.x += projectile.vx * dt;
    projectile.y += projectile.vy * dt;

    if (isBlocked(projectile.x, projectile.y, projectile.radius)) {
      addEffect({
        type: "spark",
        x: projectile.x,
        y: projectile.y,
        radius: 10,
        life: 0.18,
        age: 0,
        color: projectile.color,
      });
      return false;
    }

    const hit = state.brawlers.find((unit) => {
      if (!unit.alive || unit.team === projectile.team || unit.id === projectile.ownerId) {
        return false;
      }
      const dx = unit.x - projectile.x;
      const dy = unit.y - projectile.y;
      return dx * dx + dy * dy <= (unit.radius + projectile.radius) ** 2;
    });

    if (hit) {
      const source = state.brawlers.find((unit) => unit.id === projectile.ownerId);
      damageUnit(hit, projectile.damage, source);
      addEffect({
        type: "spark",
        x: projectile.x,
        y: projectile.y,
        radius: 12,
        life: 0.2,
        age: 0,
        color: projectile.color,
      });
      return false;
    }

    return true;
  });
}

function collectCells(unit) {
  state.cells = state.cells.filter((cell) => {
    const dx = cell.x - unit.x;
    const dy = cell.y - unit.y;
    if (dx * dx + dy * dy <= (unit.radius + cell.radius) ** 2) {
      unit.cells += 1;
      unit.health = clamp(unit.health + 190, 0, maxHealth(unit));
      awardSuper(unit, 8);
      addEffect({
        type: "pickup",
        x: cell.x,
        y: cell.y,
        radius: 18,
        life: 0.24,
        age: 0,
        color: COLORS.pickup,
      });
      return false;
    }
    return true;
  });
}

function nearestEnemy(unit) {
  let best = null;
  let bestDistance = Infinity;

  state.brawlers.forEach((other) => {
    if (!other.alive || other.team === unit.team) {
      return;
    }
    const distance = Math.hypot(other.x - unit.x, other.y - unit.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = other;
    }
  });

  return best;
}

function getAutoAimAngle(unit) {
  const target = nearestEnemy(unit);
  if (!target) {
    return unit.aimAngle;
  }

  return Math.atan2(target.y - unit.y, target.x - unit.x);
}

function getPlayerControl(unit) {
  const left = input.keys.has("arrowleft") || input.keys.has("a");
  const right = input.keys.has("arrowright") || input.keys.has("d");
  const up = input.keys.has("arrowup") || input.keys.has("w");
  const down = input.keys.has("arrowdown") || input.keys.has("s");

  let moveX = (right ? 1 : 0) - (left ? 1 : 0);
  let moveY = (down ? 1 : 0) - (up ? 1 : 0);

  if (input.touchMode) {
    moveX = input.touchMoveX;
    moveY = input.touchMoveY;
  }

  const aimAngle = input.touchMode
    ? getAutoAimAngle(unit)
    : Math.atan2(input.mouseY - unit.y, input.mouseX - unit.x);

  const shootKey = input.keys.has(" ") || input.keys.has("f");
  const shooting = input.touchMode ? input.touchShooting : input.shooting || shootKey;
  const useSuperNow = input.superPressed;
  input.superPressed = false;

  return { moveX, moveY, aimAngle, shooting, useSuperNow };
}

function getBotControl(unit, time) {
  const target = nearestEnemy(unit);
  if (!target) {
    return { moveX: 0, moveY: 0, aimAngle: unit.aimAngle, shooting: false, useSuperNow: false };
  }

  const toTarget = normalized(target.x - unit.x, target.y - unit.y);
  const distance = toTarget.len;
  const desiredRange = attackRange(unit) * 0.8;
  const lineOfSight = !lineBlocked(unit.x, unit.y, target.x, target.y, 8);

  let moveX = 0;
  let moveY = 0;

  if (!lineOfSight || distance > desiredRange) {
    let goalX = target.x;
    let goalY = target.y;

    if (!lineOfSight) {
      const flankAngle = Math.atan2(target.y - unit.y, target.x - unit.x) + Math.sin(time * 1.3 + unit.aiSeed) * 1.05;
      goalX = clamp(target.x + Math.cos(flankAngle) * 140, 70, WORLD.width - 70);
      goalY = clamp(target.y + Math.sin(flankAngle) * 140, 70, WORLD.height - 70);
    }

    const toGoal = normalized(goalX - unit.x, goalY - unit.y);
    moveX = toGoal.x;
    moveY = toGoal.y;
  } else if (distance < desiredRange * 0.55) {
    moveX = -toTarget.x;
    moveY = -toTarget.y;
  } else {
    const strafeDirection = Math.sin(time * 1.8 + unit.aiSeed) > 0 ? 1 : -1;
    moveX = -toTarget.y * strafeDirection * 0.75;
    moveY = toTarget.x * strafeDirection * 0.75;
  }

  const predictedX = target.x + target.vx * clamp(distance / unit.projectileSpeed, 0, 0.3);
  const predictedY = target.y + target.vy * clamp(distance / unit.projectileSpeed, 0, 0.3);
  const aimAngle = Math.atan2(predictedY - unit.y, predictedX - unit.x);

  const shooting = lineOfSight && distance <= attackRange(unit) + 24;
  const useSuperNow = unit.superCharge >= 100 && distance < 120;

  return { moveX, moveY, aimAngle, shooting, useSuperNow };
}

function moveUnit(unit, desiredX, desiredY, dt) {
  const move = normalized(desiredX, desiredY);
  const speedX = move.x * unit.speed;
  const speedY = move.y * unit.speed;
  const prevX = unit.x;
  const prevY = unit.y;

  const nextX = unit.x + speedX * dt;
  if (!isBlocked(nextX, unit.y, unit.radius)) {
    unit.x = nextX;
  }

  const nextY = unit.y + speedY * dt;
  if (!isBlocked(unit.x, nextY, unit.radius)) {
    unit.y = nextY;
  }

  unit.vx = (unit.x - prevX) / Math.max(dt, 0.0001);
  unit.vy = (unit.y - prevY) / Math.max(dt, 0.0001);
}

function resolveOverlaps() {
  for (let i = 0; i < state.brawlers.length; i += 1) {
    const a = state.brawlers[i];
    if (!a.alive) continue;

    for (let j = i + 1; j < state.brawlers.length; j += 1) {
      const b = state.brawlers[j];
      if (!b.alive) continue;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 0.001;
      const minDist = a.radius + b.radius + 3;

      if (dist < minDist) {
        const push = (minDist - dist) * 0.5;
        const nx = dx / dist;
        const ny = dy / dist;

        if (!isBlocked(a.x - nx * push, a.y - ny * push, a.radius)) {
          a.x -= nx * push;
          a.y -= ny * push;
        }
        if (!isBlocked(b.x + nx * push, b.y + ny * push, b.radius)) {
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }
  }
}

function endMatch() {
  state.over = true;
  state.winner = state.score.blue === state.score.red
    ? "draw"
    : state.score.blue > state.score.red
      ? "blue"
      : "red";
}

function updateUnits(dt, time) {
  state.brawlers.forEach((unit) => {
    if (!unit.alive) {
      unit.respawnTimer -= dt;
      if (unit.respawnTimer <= 0) {
        respawn(unit);
      }
      return;
    }

    unit.invuln = Math.max(0, unit.invuln - dt);
    unit.attackCooldown = Math.max(0, unit.attackCooldown - dt);

    const control = unit.isPlayer ? getPlayerControl(unit) : getBotControl(unit, time);
    unit.aimAngle += angleDiff(unit.aimAngle, control.aimAngle) * 0.24;

    if (control.useSuperNow) {
      useSuper(unit, unit.aimAngle);
    }

    if (unit.superTime > 0) {
      const prev = unit.superTime;
      unit.superTime = Math.max(0, unit.superTime - dt);
      const prevX = unit.x;
      const prevY = unit.y;

      const nextX = unit.x + unit.superVx * dt;
      if (!isBlocked(nextX, unit.y, unit.radius)) {
        unit.x = nextX;
      }

      const nextY = unit.y + unit.superVy * dt;
      if (!isBlocked(unit.x, nextY, unit.radius)) {
        unit.y = nextY;
      }

      unit.vx = (unit.x - prevX) / Math.max(dt, 0.0001);
      unit.vy = (unit.y - prevY) / Math.max(dt, 0.0001);

      if (prev > 0 && unit.superTime === 0) {
        finishSuper(unit);
      }
    } else {
      moveUnit(unit, control.moveX, control.moveY, dt);
    }

    if (control.shooting && unit.attackCooldown <= 0) {
      fireProjectile(unit, unit.aimAngle);
      unit.attackCooldown = unit.baseReload;
    }

    collectCells(unit);
    unit.health = clamp(unit.health, 0, maxHealth(unit));
  });

  resolveOverlaps();
}

function updateGame(dt, time) {
  if (!state.over) {
    state.timeLeft = Math.max(0, state.timeLeft - dt);
    if (state.timeLeft === 0) {
      endMatch();
    }

    state.cellSpawnTimer -= dt;
    if (state.cellSpawnTimer <= 0 && state.cells.length < 10) {
      spawnCell();
      state.cellSpawnTimer = rand(3.8, 6.2);
    }

    updateUnits(dt, time);
    updateProjectiles(dt);
  }

  updateEffects(dt);
  updateHud();
}

function formatTime(seconds) {
  const total = Math.ceil(seconds);
  const mins = String(Math.floor(total / 60)).padStart(1, "0");
  const secs = String(total % 60).padStart(2, "0");
  return `${mins}:${secs}`;
}

function updateHud() {
  if (player) {
    hudHealth.textContent = `${Math.ceil(player.health)} / ${maxHealth(player)}`;
    hudCells.textContent = String(player.cells);
    hudSuper.textContent = `${Math.round(player.superCharge)}%`;
  }

  if (state.over) {
    if (state.winner === "draw") {
      statusText.textContent = `Unentschieden bei ${state.score.blue}:${state.score.red}. Druecke R fuer eine neue Runde.`;
    } else if (state.winner === "blue") {
      statusText.textContent = `Dein Team gewinnt ${state.score.blue}:${state.score.red}. Druecke R fuer einen Neustart.`;
    } else {
      statusText.textContent = `Das rote Team gewinnt ${state.score.red}:${state.score.blue}. Druecke R fuer einen Neustart.`;
    }
    return;
  }

  statusText.textContent = `Blue ${state.score.blue} : ${state.score.red} Red | Zeit ${formatTime(state.timeLeft)} | ${player.alive ? "Im Match" : "Respawn laeuft"}`;
}

function drawRoundedRect(x, y, w, h, r, fillStyle, strokeStyle) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fillStyle) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  if (strokeStyle) {
    ctx.strokeStyle = strokeStyle;
    ctx.stroke();
  }
}

function drawArena() {
  const bg = ctx.createLinearGradient(0, 0, 0, WORLD.height);
  bg.addColorStop(0, COLORS.bg2);
  bg.addColorStop(1, COLORS.bg1);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, WORLD.width, WORLD.height);

  ctx.fillStyle = COLORS.grid;
  for (let x = 0; x <= WORLD.width; x += 32) {
    ctx.fillRect(x, 0, 1, WORLD.height);
  }
  for (let y = 0; y <= WORLD.height; y += 32) {
    ctx.fillRect(0, y, WORLD.width, 1);
  }

  ctx.fillStyle = "rgba(89, 213, 255, 0.06)";
  ctx.fillRect(0, 0, 118, WORLD.height);
  ctx.fillStyle = "rgba(255, 111, 134, 0.06)";
  ctx.fillRect(WORLD.width - 118, 0, 118, WORLD.height);

  walls.forEach((wall) => {
    drawRoundedRect(wall.x, wall.y, wall.w, wall.h, 14, COLORS.wall, COLORS.wallEdge);
  });
}

function drawCells() {
  state.cells.forEach((cell) => {
    const bob = Math.sin(performance.now() * 0.004 + cell.bob) * 3;
    ctx.save();
    ctx.translate(cell.x, cell.y + bob);
    ctx.beginPath();
    ctx.fillStyle = "rgba(127,255,212,0.18)";
    ctx.arc(0, 0, cell.radius + 8, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = COLORS.pickup;
    ctx.fillRect(-7, -7, 14, 14);
    ctx.restore();
  });
}

function drawProjectiles() {
  state.projectiles.forEach((projectile) => {
    ctx.beginPath();
    ctx.fillStyle = projectile.color;
    ctx.shadowColor = projectile.color;
    ctx.shadowBlur = 14;
    ctx.arc(projectile.x, projectile.y, projectile.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  });
}

function drawEffects() {
  state.effects.forEach((effect) => {
    const progress = clamp(effect.age / Math.max(effect.maxLife, 0.0001), 0, 1);
    ctx.save();
    ctx.globalAlpha = clamp(1 - progress, 0, 1);
    ctx.strokeStyle = effect.color;
    ctx.fillStyle = effect.color;

    if (effect.type === "ring") {
      const radius = lerp(effect.radius, effect.maxRadius, progress);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(effect.x, effect.y, radius, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(effect.x, effect.y, effect.radius * (0.6 + progress), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  });
}

function drawBrawler(unit) {
  if (!unit.alive) {
    return;
  }

  const color = unit.team === "blue" ? COLORS.blue : COLORS.red;
  const rim = unit.team === "blue" ? COLORS.blueDark : COLORS.redDark;

  if (unit.isPlayer) {
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(unit.x, unit.y);
    ctx.lineTo(
      unit.x + Math.cos(unit.aimAngle) * (attackRange(unit) * 0.6),
      unit.y + Math.sin(unit.aimAngle) * (attackRange(unit) * 0.6)
    );
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.fillStyle = COLORS.shadow;
  ctx.beginPath();
  ctx.ellipse(unit.x, unit.y + unit.radius + 4, unit.radius * 0.9, unit.radius * 0.45, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.fillStyle = rim;
  ctx.arc(unit.x, unit.y, unit.radius + 3, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.fillStyle = color;
  ctx.arc(unit.x, unit.y, unit.radius, 0, Math.PI * 2);
  ctx.fill();

  const weaponX = unit.x + Math.cos(unit.aimAngle) * (unit.radius + 4);
  const weaponY = unit.y + Math.sin(unit.aimAngle) * (unit.radius + 4);
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(unit.x, unit.y);
  ctx.lineTo(weaponX, weaponY);
  ctx.stroke();

  if (unit.invuln > 0) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(unit.x, unit.y, unit.radius + 7 + Math.sin(performance.now() * 0.015) * 2, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (unit.superCharge >= 100) {
    ctx.strokeStyle = COLORS.gold;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(unit.x, unit.y, unit.radius + 10, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  const healthWidth = 48;
  const healthX = unit.x - healthWidth / 2;
  const healthY = unit.y - unit.radius - 18;
  const healthPct = clamp(unit.health / maxHealth(unit), 0, 1);

  drawRoundedRect(healthX, healthY, healthWidth, 6, 4, COLORS.healthBack);
  drawRoundedRect(
    healthX,
    healthY,
    Math.max(6, healthWidth * healthPct),
    6,
    4,
    healthPct > 0.45 ? "#55f09d" : healthPct > 0.2 ? COLORS.gold : COLORS.red
  );

  ctx.fillStyle = COLORS.text;
  ctx.font = '12px "Avenir Next", "Trebuchet MS", sans-serif';
  ctx.textAlign = "center";
  ctx.fillText(unit.name, unit.x, healthY - 6);
}

function drawScoreboard() {
  drawRoundedRect(350, 14, 260, 54, 18, "rgba(6,14,24,0.78)", "rgba(255,255,255,0.08)");

  ctx.textAlign = "center";
  ctx.fillStyle = COLORS.blue;
  ctx.font = '700 22px "Avenir Next", "Trebuchet MS", sans-serif';
  ctx.fillText(String(state.score.blue), 392, 48);

  ctx.fillStyle = COLORS.text;
  ctx.font = '700 18px "Avenir Next", "Trebuchet MS", sans-serif';
  ctx.fillText(formatTime(state.timeLeft), 480, 48);

  ctx.fillStyle = COLORS.red;
  ctx.font = '700 22px "Avenir Next", "Trebuchet MS", sans-serif';
  ctx.fillText(String(state.score.red), 568, 48);
}

function drawRespawnBanner() {
  if (!player || player.alive || state.over) {
    return;
  }

  drawRoundedRect(332, 472, 296, 42, 18, "rgba(6,14,24,0.82)", "rgba(255,255,255,0.08)");
  ctx.textAlign = "center";
  ctx.fillStyle = COLORS.text;
  ctx.font = '700 17px "Avenir Next", "Trebuchet MS", sans-serif';
  ctx.fillText(`Respawn in ${player.respawnTimer.toFixed(1)}s`, 480, 498);
}

function drawOverlay() {
  if (!state.over) {
    return;
  }

  ctx.fillStyle = "rgba(4, 9, 16, 0.62)";
  ctx.fillRect(0, 0, WORLD.width, WORLD.height);

  drawRoundedRect(240, 130, 480, 280, 28, "rgba(9, 18, 31, 0.94)", "rgba(255,255,255,0.08)");

  ctx.textAlign = "center";
  ctx.fillStyle = state.winner === "blue" ? COLORS.blue : state.winner === "red" ? COLORS.red : COLORS.gold;
  ctx.font = '700 38px "Avenir Next", "Trebuchet MS", sans-serif';
  ctx.fillText(
    state.winner === "draw" ? "Unentschieden" : state.winner === "blue" ? "Sieg" : "Niederlage",
    WORLD.width / 2,
    206
  );

  ctx.fillStyle = COLORS.text;
  ctx.font = '600 22px "Avenir Next", "Trebuchet MS", sans-serif';
  ctx.fillText(`Final Score ${state.score.blue} : ${state.score.red}`, WORLD.width / 2, 248);

  ctx.font = '500 16px "Avenir Next", "Trebuchet MS", sans-serif';
  ctx.fillStyle = COLORS.muted;
  ctx.fillText(`Nova KOs ${player.kills} | Deaths ${player.deaths} | Cells ${player.cells}`, WORLD.width / 2, 286);
  ctx.fillText("Druecke R fuer eine neue Runde", WORLD.width / 2, 336);
}

function render() {
  drawArena();
  drawCells();
  drawProjectiles();
  state.brawlers.forEach(drawBrawler);
  drawEffects();
  drawScoreboard();
  drawRespawnBanner();
  drawOverlay();
}

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.033);
  lastTime = now;
  updateGame(dt, now / 1000);
  render();
  requestAnimationFrame(frame);
}

function setTouchJoystick(clientX, clientY) {
  input.touchMode = true;
  const rect = joystickPad.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const dx = clientX - centerX;
  const dy = clientY - centerY;
  const maxRadius = rect.width * 0.32;
  const move = normalized(dx, dy);
  const distance = Math.min(move.len, maxRadius);
  const knobX = move.x * distance;
  const knobY = move.y * distance;

  joystickKnob.style.transform = `translate(${knobX}px, ${knobY}px)`;
  input.touchMoveX = move.len ? clamp(dx / maxRadius, -1, 1) : 0;
  input.touchMoveY = move.len ? clamp(dy / maxRadius, -1, 1) : 0;
}

function resetTouchJoystick() {
  joystickKnob.style.transform = "translate(0px, 0px)";
  input.touchMoveX = 0;
  input.touchMoveY = 0;
}

canvas.addEventListener("mousemove", (event) => {
  const rect = canvas.getBoundingClientRect();
  const scaleX = WORLD.width / rect.width;
  const scaleY = WORLD.height / rect.height;
  input.mouseX = (event.clientX - rect.left) * scaleX;
  input.mouseY = (event.clientY - rect.top) * scaleY;
});

canvas.addEventListener("mousedown", (event) => {
  if (event.button === 0) {
    input.shooting = true;
  }
});

window.addEventListener("mouseup", (event) => {
  if (event.button === 0) {
    input.shooting = false;
  }
});

canvas.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  input.superPressed = true;
});

window.addEventListener("keydown", (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key.toLowerCase();

  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " ", "shift", "r"].includes(key) || ["w", "a", "s", "d", "f"].includes(key)) {
    event.preventDefault();
  }

  if (key === "shift" || key === "q") {
    if (!input.superHeld) {
      input.superPressed = true;
    }
    input.superHeld = true;
  }

  if (key === "r") {
    resetGame();
  }

  if (key === " ") {
    input.keys.add(" ");
  } else {
    input.keys.add(key);
  }
});

window.addEventListener("keyup", (event) => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key.toLowerCase();
  if (key === "shift" || key === "q") {
    input.superHeld = false;
  }
  if (key === " ") {
    input.keys.delete(" ");
  } else {
    input.keys.delete(key);
  }
});

let joystickPointerId = null;

joystickPad.addEventListener("pointerdown", (event) => {
  joystickPointerId = event.pointerId;
  joystickPad.setPointerCapture(event.pointerId);
  setTouchJoystick(event.clientX, event.clientY);
});

joystickPad.addEventListener("pointermove", (event) => {
  if (event.pointerId === joystickPointerId) {
    setTouchJoystick(event.clientX, event.clientY);
  }
});

function releaseJoystick(event) {
  if (event.pointerId === joystickPointerId) {
    joystickPointerId = null;
    resetTouchJoystick();
  }
}

joystickPad.addEventListener("pointerup", releaseJoystick);
joystickPad.addEventListener("pointercancel", releaseJoystick);

shootButton.addEventListener("pointerdown", () => {
  input.touchMode = true;
  input.touchShooting = true;
});

function stopTouchShooting() {
  input.touchShooting = false;
}

shootButton.addEventListener("pointerup", stopTouchShooting);
shootButton.addEventListener("pointercancel", stopTouchShooting);
shootButton.addEventListener("pointerleave", stopTouchShooting);

superButton.addEventListener("pointerdown", () => {
  input.touchMode = true;
  input.superPressed = true;
});

resetGame();
requestAnimationFrame(frame);
