# stykanimate-mcp

An MCP (Model Context Protocol) server that turns an AI agent into a fight
choreographer: complete stick-figure fight animations as `.styk` projects the
StykAnimate app opens directly — no Python, no browser automation, no engine
build.

```bash
node mcp/server.mjs        # from the repository root; Node 18+, zero dependencies
```

Claude Desktop / Cursor / VS Code MCP configuration:

```json
{"mcpServers": {"stykanimate": {"command": "node", "args": ["/path/to/StykAnimate-App/mcp/server.mjs"]}}}
```

## Quick start for agents

1. `create_project` — Blue vs Red appears, facing each other.
2. `list_actions` → `choreograph` with beats like
   `{fighter: "Blue", action: "roundhouse-kick", atTick: 48}`.
   Reactions, idle fill, impact VFX, impact SFX and camera shake are automatic.
3. `preview` to look, `set_pose` to fix a joint, `validate` to check.
4. `save_project` → open the `.styk` in StykAnimate → export MP4.

Full documentation: [docs/MCP.md](../docs/MCP.md). Example fight: `node scripts/build-demo-fight.mjs` writes `mcp/examples/blue-vs-red-demo.styk`.

## Highlights

- 50-move combat library (punches, kicks, kung fu, defense, reactions,
  acrobatics, hero and villain power moves) authored with anatomical IK —
  knees cannot bend backwards, in keys or inbetweens, either facing.
- Reactions cut in on the exact impact tick; nobody stands still; idle gaps
  are filled with living guard bounces.
- Impact-synced VFX from the app's combat preset pack and 17 locally
  synthesized impact/whoosh/power sounds embedded in the project.
- Documents are validated with the app's own validators before being written.
