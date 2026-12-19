// One sample per animation frame. Axis values remain available to every
// simulation tick in that frame, but each press is delivered only once.
const clamp = v => Math.max(-1, Math.min(1, v));
function stick(axis) {
  const v = Math.abs(axis || 0);
  if (v < .14) return 0;
  const t = clamp((v - .14) / .86);
  return Math.sign(axis) * t * (.55 + .45 * t);
}
export function controller() {
  const input = { roll: 0, canopyRoll: 0, pitch: 0, fine: false, rear: false, brake: 0, lookX: 0, lookY: 0, orbitX: 0, orbitY: 0, zoom: 0, press: 0, move: 0 };
  let index = -1, held = 0, direction = 0, repeat = 0, blocked = false, unavailable = false;
  function clear() {
    input.roll = input.canopyRoll = input.pitch = input.brake = input.lookX = input.lookY = input.orbitX = input.orbitY = input.zoom = input.press = input.move = 0;
    input.fine = input.rear = false;
    held = direction = 0;
  }
  function read(pad) {
    const buttons = pad.buttons;
    let down = 0;
    for (let i = 0; i < Math.min(16, buttons.length); i++) if (buttons[i].pressed) down |= 1 << i;
    const x = stick(pad.axes[0]), y = stick(pad.axes[1]);
    const rx = stick(pad.axes[2]), ry = stick(pad.axes[3]);
    const lt = buttons[6]?.value || 0, rt = buttons[7]?.value || 0;
    if (index < 0 && !(down || x || y || rx || ry || lt > .1 || rt > .1)) return false;
    index = pad.index;
    input.press = blocked ? 0 : down & ~held;
    held = down;
    input.fine = !!(down & (1 << 4));
    input.rear = !!(down & (1 << 11)); // R3, held independently of stick deflection
    const turn = rt - lt;
    input.roll = clamp(x + (Math.abs(turn) > .06 ? turn : 0));
    input.pitch = y;
    // Common travel brakes the wing, the difference steers it.
    input.brake = Math.max(0, (Math.min(lt, rt) - .06) / .94);
    // Keep small differences between partly depressed triggers. Together
    // with brake this reproduces both independent toggle positions.
    input.canopyRoll = clamp(x + (Math.max(.06, rt) - Math.max(.06, lt)) / .94);
    // Live view uses the right stick exclusively. Photo mode can use either.
    input.lookX = rx; input.lookY = ry;
    input.orbitX = rx || x; input.orbitY = ry || y;
    input.zoom = turn;
    const nav = (down >> 12) & 15;
    // 1 up, 2 down, 4 left, 8 right. Use raw axes for menu navigation.
    return nav || (Math.abs(pad.axes[0]) > .58 ? pad.axes[0] < 0 ? 4 : 8 :
      Math.abs(pad.axes[1]) > .58 ? pad.axes[1] < 0 ? 1 : 2 : 0);
  }
  return {
    input,
    reset() { clear(); blocked = true; },
    poll(now, onDisconnect) {
      if (unavailable) return false;
      let pads;
      try { pads = navigator.getGamepads?.(); }
      catch { unavailable = true; clear(); return false; }
      if (!pads) return false;
      const pad = pads[index];
      let dir = 0;
      if (index >= 0 && !pad?.connected) {
        clear(); index = -1; onDisconnect(); return false;
      }
      if (pad) dir = read(pad);
      else {
        for (const p of pads) {
          if (!p?.connected || p.axes.length < 2 || !p.buttons.length) continue;
          dir = read(p);
          if (index >= 0) break;
        }
      }
      input.move = 0;
      if (!blocked && dir && (dir !== direction || now >= repeat)) {
        input.move = dir;
        repeat = now + (dir === direction ? 145 : 390);
      }
      direction = dir; blocked = false;
      return index >= 0;
    },
  };
}

// Use the real buttons and handlers, including disabled states and map scrolling.
export function selection() {
  let selected = null;
  function mark(el) {
    if (el === selected) return;
    selected?.classList.remove('padFocus');
    selected = el;
    if (!el) return;
    el.classList.add('padFocus');
    if (el.classList.contains('place')) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  return {
    clear: () => mark(null),
    navigate(rows, fallback, dir, confirm) {
      const grid = rows.map(row => row.filter(el => el && !el.disabled && el.getClientRects().length)).filter(row => row.length);
      if (!grid.length) return;
      let y = grid.findIndex(row => row.includes(selected));
      if (y < 0) {
        mark(grid.flat().includes(fallback) ? fallback : grid[0][0]);
        y = grid.findIndex(row => row.includes(selected));
      }
      let x = grid[y].indexOf(selected);
      if (dir & 3) {
        y = (y + (dir & 1 ? -1 : 1) + grid.length) % grid.length;
        const active = grid[y].findIndex(el => el.classList.contains('place') && el.getAttribute('aria-pressed') === 'true');
        x = active >= 0 ? active : Math.min(x, grid[y].length - 1);
      } else if (dir & 12) {
        x = (x + (dir & 4 ? -1 : 1) + grid[y].length) % grid[y].length;
      }
      mark(grid[y][x]);
      if (confirm) selected.click();
    },
  };
}
