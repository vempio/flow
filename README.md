# Flow

A canvas for agents. Agents create and revise Mermaid diagrams over MCP; you watch every revision render live, comment on nodes, and export.

This is vempio's version of Flow, started from [rawnly/flow](https://github.com/rawnly/flow) (MIT). It adds colouring a diagram by the state of the spec it shows, read from a status file that [WhittleSpec](https://github.com/vempio/WhittleSpec) writes.

Requires Node 20+.

## Install

### Pi

```sh
pi install git:github.com/vempio/flow
```

Pi clones the repository, installs its dependencies and builds the viewer.

### Claude Code, Codex and other MCP clients

Flow isn't published on npm, so build it from a clone (needs [bun](https://bun.sh)):

```sh
git clone https://github.com/vempio/flow ~/flow
cd ~/flow && bun install && bun run build
```

Then point your client at the built server. Claude Code:

```sh
claude mcp add flow -- node ~/flow/dist/server/mcp.js
```

Add `--scope project` to write it to the repo's `.mcp.json` instead of your user config. To get viewer comments back into the conversation automatically, also install the hooks (see [Closing the loop without pi](#closing-the-loop-without-pi)):

```sh
node ~/flow/dist/server/hook.js --print   # paste into .claude/settings.json
```

Codex:

```sh
codex mcp add flow -- node ~/flow/dist/server/mcp.js
```

Codex has no hooks, so use the `wait_for_feedback` tool to receive comments (see below).

Any other MCP client, in its config (`.mcp.json`, `mcp.json`, ...), with the clone's absolute path:

```json
{
  "mcpServers": {
    "flow": {
      "command": "node",
      "args": ["/home/you/flow/dist/server/mcp.js"],
      "env": {
        "FLOW_DIR": ".flow",
        "FLOW_AGENT_NAME": "claude"
      }
    }
  }
}
```

To update, `git pull` in the clone and run `bun run build` again.

The first MCP process also serves the viewer at <http://127.0.0.1:4729> and opens it in your browser on the first diagram.

## Configuration

All optional, set as environment variables.

| Variable | Default | Purpose |
|---|---|---|
| `FLOW_DIR` | `./.flow` | Where diagrams are stored (`<FLOW_DIR>/diagrams/*.json`) |
| `FLOW_PORT` | `4729` | Viewer port |
| `FLOW_AGENT_NAME` | | Author name shown in history |

## Tools

| Tool | What it does |
|---|---|
| `create_diagram` | New diagram. Invalid Mermaid is rejected with the parser error. |
| `update_diagram` | New revision (full source). |
| `list_diagrams` / `get_diagram` | Read diagrams, any revision, history. |
| `get_feedback` | Human comments, each anchored to a node id. |
| `wait_for_feedback` | Block until the human leaves feedback, then return it. |
| `resolve_feedback` | Mark a comment fixed, with a reply. |

Tip: label nodes as `id["Title<br/>subtitle"]` for the two-line style. The viewer highlights what changed since the previous revision on its own.

## Skill

[`skills/flow/SKILL.md`](skills/flow/SKILL.md) teaches agents the workflow (feedback loop, edit conflicts, diagram style). Pi loads it with the package. For Claude Code, copy it to `.claude/skills/flow/SKILL.md`.

## Viewer

| Tab | What you can do |
|---|---|
| **Diagram** | Pan (drag / scroll), zoom (pinch / ⌘-scroll), click a node to add a comment to your review, then **Send to agent** to deliver all comments at once (comments stay drafts until then, like a PR review), `[` `]` to step through revisions. |
| **Edit** | Change the Mermaid source with a live preview (your changes in blue). `⌘S` saves a revision by *you*. Tick **Ask the agent to adjust after my edit** to have the agent tidy up around it. Editing an old revision restores it as a new one. |
| **Changes** | Line diff against any earlier revision. |

**Export:** SVG, PNG 2×, SVG markup, or copy as a Markdown code block.

**No overwrites:** if the agent saves while you edit, you're warned before replacing it. If you edited since the agent last looked, its `update_diagram` is refused with your current source, so it builds on your edit.

## Closing the loop without pi

Outside pi, nothing pushes viewer comments into the conversation, so there are two opt-in ways to get them back to the agent:

- **`wait_for_feedback` tool (any MCP client).** Blocks until the human leaves feedback (default 50s, max 600s), then returns it. The agent loops: update, wait, address, `resolve_feedback`, wait. Works in Codex and anything else that speaks MCP.
- **Claude Code hooks**. `flow-hook` reads feedback from `FLOW_DIR` (default `<cwd>/.flow`). On `PostToolUse` after Claude draws, it waits like a plan review, with no time limit, until you press **Send to agent** (your review goes back to Claude) or **Looks good** (Claude carries on). It only waits once no feedback is left open, so Claude can update and resolve first. Press Esc in Claude Code to stop waiting. On `UserPromptSubmit` it adds the feedback to your prompt; on `Stop` it blocks the agent from finishing while feedback is open (once per turn, so an unresolved item can't loop forever). Print the settings to paste into `.claude/settings.json`:

  ```sh
  node ~/flow/dist/server/hook.js --print
  ```

Outside a review wait, hooks can't wake an idle session: they fire when you prompt or when the agent is about to stop.

## Pi extension extras

On top of the tools, the pi extension:

- **Returns feedback automatically.** *Send to agent* in the viewer delivers your review into the conversation; the agent revises the diagram and resolves it. Only diagrams the current session created or edited are delivered.
- **Opens the viewer** on the first diagram created. `/flow [id]` opens it any time.
- **Shows open feedback count** in the footer.
- **Supports several agents per project.** Writes are locked per diagram, so agents, MCP servers and the viewer never clobber each other. Feedback goes to the session that wrote the latest revision. If the session hosting the viewer exits, another takes over within seconds.

## Develop

```sh
bun install
bun run build        # required once: builds the viewer into dist/
bun run seed         # synthetic demo diagrams
bun run dev:server   # API on :4729
bun run dev          # Vite viewer with /api proxied
bun test
```

Use your working copy in Pi instead of the installed package:

```sh
pi install /path/to/flow     # or: pi -e /path/to/flow/pi/extension.ts
```

Release: push to `main`. Pi updates git packages on start; clone installs update with `git pull` and `bun run build`.
