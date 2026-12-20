# GateCraft Lite

A digital logic simulator that runs in the browser. Place and wire logic gates on a fixed grid, watch signals travel as HIGH/LOW, simulate feedback circuits (SR latch, oscillator) without stack overflows, and save circuits as JSON.

Built for Script Wars 2026, Task 05, with **pure HTML, CSS and JavaScript**. No libraries, no build step.

The look is Minecraft blocks meets neo-brutalism: textured pixel blocks, thick black borders, hard offset shadows, redstone-red for HIGH signals, on a dark IDE layout.

> **Screenshots / recording:** add your own capture here before submitting, for example `![GateCraft](screenshot.png)`.
> **Live site:** add your deployed link here.
> ##Live Demo
> https://gatecraft-lite-beta.vercel.app/
> 
## Run it

Open `index.html` in a browser. That is all. (Fonts load from Google Fonts; without internet it falls back to monospace and everything still works.)

Files: `index.html`, `style.css`, `app.js`, `README.md`.

## Features

| Checkpoint | What is built |
| --- | --- |
| 1. Workspace and wiring | 28 x 18 fixed grid (40 px cells). Place, drag and delete AND, OR, NOT, XOR, Toggle Input and LED Output. Click an output pin, then an input pin to wire. Click a wire to delete it. HIGH is bright red with a glow on wires and pins; LEDs light up gold. |
| 2. Tick engine | Double-buffered tick loop. Play, Pause, Single-Step and Tick Speed (1-30 ticks/s). SR latch and oscillator run with no recursion. |
| 3. Save, load, preset | Export and import JSON, autosave to `localStorage` after every change, three one-click presets (Half Adder, SR Latch, Oscillator). |
| Optional | Clock Pulse block, NAND and NOR blocks, Undo/Redo (Ctrl+Z, Ctrl+Y), live Timing Diagram. |

### Controls

- **Place:** click a block in the sidebar, then click the grid. `Esc` stops placing.
- **Move:** drag a block. It snaps to the grid and snaps back if dropped on another block.
- **Operate:** click a Toggle to flip it. Click a Clock to change its speed (1, 2, 4 or 8 ticks per half cycle).
- **Wire:** output pin, then input pin (or the other way round). An input accepts one wire; a new wire replaces the old one.
- **Delete:** select a block and press `Delete`, use the Delete button, or right-click it. Click a wire to remove it.
- **Simulation:** `Space` play/pause, `.` single step.

## How the tick loop works

State is a directed graph kept in two `Map`s:

```js
gates: Map<gateId, { id, type, x, y, out, on, period, label, inputPinIds[], outputPinId }>
wires: Map<inputPinId, { id, fromGate, toGate, toIndex, value }>
```

`wires` is keyed by the **input pin id** (`"g3:in1"`). An input pin can hold only one wire, so the key is unique and a gate finds its inputs with one lookup.

```js
function stepSimulation() {
  const nextTick = tick + 1;
  const nextStates = new Map();

  // Phase 1: READ. Every gate reads the wire values left by the previous tick.
  for (const gate of gates.values()) {
    const inputs = gate.inputPinIds.map((pinId) => wires.get(pinId)?.value ?? 0);
    nextStates.set(gate.id, evaluateGate(gate, inputs, nextTick));
  }
  // Phase 2: WRITE. Only now are new outputs pushed onto the wires.
  for (const [gateId, outputVal] of nextStates) {
    gates.get(gateId).out = outputVal;
    propagateFromGate(gateId, outputVal, wires);
  }
  tick = nextTick;
  // ...record timing history, repaint classes
}
```

`evaluateGate` is a plain `switch` on the gate type. There is no `getOutput()` that calls other gates, so a loop in the circuit is just data, never recursion.

## JSON schema

```json
{
  "app": "GateCraft",
  "version": 1,
  "nextId": 7,
  "gates": [
    { "id": "g1", "type": "TOGGLE", "x": 2, "y": 3, "on": true, "label": "A" },
    { "id": "g3", "type": "XOR", "x": 10, "y": 3 },
    { "id": "g5", "type": "LED", "x": 18, "y": 3, "label": "SUM" }
  ],
  "wires": [
    { "id": "w1", "from": "g1", "to": "g3", "pin": 0 },
    { "id": "w5", "from": "g3", "to": "g5", "pin": 0 }
  ]
}
```

- `type`: `TOGGLE`, `LED`, `NOT`, `AND`, `OR`, `XOR`, `NAND`, `NOR`, `CLOCK`.
- `x`, `y`: top-left grid cell of the block.
- `on` (TOGGLE only) and `period` (CLOCK only, 1/2/4/8) are optional.
- A wire goes from the output of gate `from` to input number `pin` (0-based) of gate `to`.
- Signal values are not saved. They are rebuilt by the first ticks after loading.

Imports are validated before any state changes: unknown types, duplicate ids and wires pointing at missing blocks or pins are rejected or skipped, and an error toast explains what went wrong.

---

## README questions

### Question 01: two ticks of an SR latch, and why the second buffer matters

The SR Latch preset uses two NOR gates: `g3` is Q = NOR(R, QN) and `g4` is QN = NOR(S, Q). Input pins are `g3:in0` (R), `g3:in1` (from g4), `g4:in0` (S), `g4:in1` (from g3). Toggles are `g1` (R, off) and `g2` (S, on). All `wires` values start at 0.

**Tick 1** (`tick` goes 0 to 1). Phase 1 reads the old wires, all 0:

- `g1` gives 0, `g2` gives 1 (its `on` flag), `g3` gives NOR(0,0) = 1, `g4` gives NOR(0,0) = 1.
- `nextStates` = { g1: 0, g2: 1, g3: 1, g4: 1 }.

Phase 2 writes: `wires.get('g3:in1').value = 1`, `wires.get('g4:in0').value = 1`, `wires.get('g4:in1').value = 1`.

**Tick 2** (1 to 2). Phase 1 reads the values just written:

- `g3` reads `[g3:in0 = 0, g3:in1 = 1]`, so NOR = 0.
- `g4` reads `[g4:in0 = 1, g4:in1 = 1]`, so NOR = 0.
- `nextStates` = { g3: 0, g4: 0 }. Phase 2 writes 0 to `g4:in1` and `g3:in1`.

On tick 3 `g3` reads `[0,0]` and `g4` reads `[1,0]`, so Q = 1 and QN = 0. Tick 4 confirms it: the latch is stable at Q = 1.

**What breaks if wires are updated directly (single buffer):**

1. The result depends on the order of `gates.values()`. If `g3` is evaluated first and writes its output straight onto `g4:in1`, `g4` sees a value from the *current* tick, while `g3` saw an old value from `g4`. Reorder the gates and the same circuit gives a different answer.
2. A "tick" stops meaning anything: a chain of gates settles in one pass in one order and not in another, so Single-Step, tick speed and the timing diagram would show unrelated states.
3. Symmetric feedback no longer behaves like hardware. With two buffers, both NORs update at the same instant. With one buffer, the second gate always wins the race, which hides real latch behaviour such as the symmetric flip when S and R are both released from 0,0.

(Normal for a synchronous simulator: powering up with S = R = 0 makes both NORs flip together for a few ticks until one input is set. The preset starts with S on to avoid this.)

### Question 02: deleting a gate with 3 wires, and ID clashes after import

`deleteGate(id)` does all of this in one pass:

**State**
- `wires`: every entry with `w.fromGate === id` or `w.toGate === id` is deleted, whether the gate was the source or the target. This includes a self-loop. No wire is left pointing at a missing gate.
- `gates.delete(id)`.
- `histories.delete(id)`: the timing-diagram trace for that block.
- `selectedId` is cleared if it was this gate.
- `pending` is cleared if a half-drawn wire started on this gate.

**Screen**
- `renderAll()` empties `layerWires` and `layerGates` and rebuilds them from state, so the gate's SVG group (body, bevels, label, pins) and all 3 wire paths disappear, and `gateRefs` / `wireRefs` are cleared with them.
- `updateChrome()` refreshes the Blocks and Wires counters, the Delete button and the empty-board message; the timing diagram redraws without that row.
- `commit()` pushes an undo snapshot and autosaves, and a toast reports "Deleted AND gate and 3 wires."

**ID clashes after import:** `applyData(data)` calls `parseCircuit`, which scans every gate id and wire id in the file plus the saved `nextId`, takes the highest trailing number, and sets `idCounter` to that plus one. All new ids come from `uid(prefix)`, which also loops past any id already present in `gates` or in `wires`:

```js
function uid(prefix) {
  let id;
  do { id = prefix + (idCounter++); } while (gates.has(id) || wireIdInUse(id));
  return id;
}
```

So after importing `g1`..`g6`, the next gate is `g7` (or higher), never a repeat. Undo/redo keeps the larger of the old counter and the snapshot's counter, so a deleted id is not reused by accident.

---

## User-story checklist

- [x] Fixed-grid workspace in pure SVG
- [x] Place, drag, delete AND, OR, NOT, XOR, Toggle Input, LED Output
- [x] Wire output to input, click a wire to delete it
- [x] HIGH and LOW shown on wires, pins and LEDs in real time
- [x] Double-buffered tick loop with Play, Pause, Step, Speed
- [x] SR latch and oscillator run without stack overflow
- [x] Deleting a gate removes all attached wires
- [x] One-click presets (Half Adder, SR Latch, Oscillator)
- [x] JSON export/import plus localStorage autosave
- [x] Optional: Clock Pulse, Undo/Redo, Timing Diagram
- [x] No console errors across wiring, deletion and import/export
- [ ] Add your screenshots or recording above and deploy (GitHub Pages or Netlify: upload the four files)
