# The StykAnimate MCP server

The MCP server in `mcp/` lets an AI agent (or you, through one) build complete
stick-figure fight animations as `.styk` projects — the same files the app
opens, with the same effects, sounds and camera work — without Python scripts
or browser automation. It is dependency-free Node: the server speaks the Model
Context Protocol over stdio, authors the document in plain JSON, and validates
it with the app's own validators before writing it.

```
agent ──MCP (stdio JSON-RPC)──> mcp/server.mjs ──> fight.styk ──> StykAnimate ──> MP4
```

## Install

The server runs from the repository root with Node 18 or newer:

```
node mcp/server.mjs
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "stykanimate": {
      "command": "node",
      "args": ["/path/to/StykAnimate-App/mcp/server.mjs"]
    }
  }
}
```

Cursor (`.cursor/mcp.json`) and VS Code MCP use the same command shape.
There are no dependencies to install.

## The workflow

1. **`create_project`** — Blue versus Red by default: a kung fu hero on the
   left facing right, a brawler villain on the right facing left.
2. **`list_actions`** — the combat action library (punches, kicks, kung fu,
   defense, reactions, acrobatics, power moves), each with duration, impact
   ticks and difficulty.
3. **`choreograph`** — hand it a beat list `{fighter, action, atTick}` and it
   compiles the fight:
   - reactions cut in exactly on impact ticks (a hit interrupts — nobody takes
     a punch while posing calmly), scaled to the room the defender has before
     their next move;
   - every gap is filled with the fighter's guard bounce, so nobody ever
     stands still;
   - impact VFX, impact sounds, a follow camera and hit shakes are placed
     automatically (each can be turned off).
4. **`preview`** — SVG frames plus ASCII sketches to check the fight while
   building it; **`get_pose`** / **`set_pose`** read and drag joints at any
   tick (degrees, friendly joint names, joint-limit checked).
5. **`validate`** then **`save_project`** — the quality gate, then a `.styk`
   the app opens with File → Open and exports to video.

## What keeps the animation good

- **No backward-bending limbs.** Every pose key — and every inbetween the
  engine will tween between keys, facing either way — is checked against
  anatomical joint limits: knees must fold toward the body's front (the
  geometric rule, correct even mid-flip), elbows and knees never fold onto
  themselves, the head stays within ±60° of the spine. The library is built
  with IK that can only fold the right way (`scripts/build-action-library.mjs`).
- **The tween is the app's tween.** Sampling uses the app's own easing code
  (`src/keyframe-easing.mjs`) and the same parent-relative shortest-arc
  interpolation the engine runs, so previews match playback exactly.
- **The document is the app's document.** Files are validated by the app's own
  `validateScene` chain before they are written, so a saved project always
  opens.

## The catalogues

- **Actions** (`mcp/actions/*.json`, 50 moves): `list_actions` or read the
  `stykanimate://actions` resource. Authored facing left; mirrored
  automatically for right-facing fighters.
- **VFX**: the app's full preset catalogue including the combat pack —
  Punch/Kick/Heavy impact, Ground slam, Impact sparks, Dust kick, Speed blur,
  Power burst, Energy charge, Dark power up, Energy blast, Lightning strike,
  Hero aura, Villain aura, Battle heat, Midnight duel — via `add_vfx` or the
  `stykanimate://vfx` resource.
- **SFX** (`mcp/lib/sfx-synth.mjs`): 17 locally synthesized sounds — punches,
  kicks, whooshes, blocks, impacts, shockwaves, landings, dashes, clashes and
  the blue/red power sounds — embedded as 48 kHz WAV at the exact impact
  tick. Nothing is downloaded; the licence is unambiguous.
- **Prompts**: `quick-fight`, `storyboard-fight`, `polish`.

## Example

`node scripts/build-demo-fight.mjs` writes `mcp/examples/blue-vs-red-demo.styk`,
a complete 20-second fight built with the same libraries: 19 impacts with
reactions, VFX and sound, a follow camera with hit shakes, a power exchange,
Blue's finisher combo, and the cliffhanger — Red rising with dark power while
Blue braces. Open it in StykAnimate (File → Open) and export it. The action
library under `mcp/actions/` is built the same way, on demand, by
`scripts/build-action-library.mjs`.

## Tests

```
node --test tests/mcp-actions.test.mjs tests/mcp-choreograph.test.mjs tests/mcp-sfx.test.mjs tests/mcp-server.test.mjs
```

No engine build required; the suite runs on plain Node and is part of
`npm test`.
