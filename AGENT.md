---
description: "A Claude-powered Minecraft bot that tries to survive on its own: gathers, crafts, eats and shelters through the night. Built on Mindcraft CE."
tags:
  - minecraft
  - survival
  - claude
  - ai-agent
authors:
  - name: Simon Guerrier
    account: simon
capabilities:
  - Plays Minecraft survival autonomously from a single goal
  - Mines, crafts and builds through native tool calls
  - Plays fair by default: only knows what a survival player could see
  - Traces every turn, model call and in-game action with OpenTelemetry
integrations:
  - anthropic
repository: github:Simwar/astro-mindcraft-ce
---

# Mindcraft Survival

[Mindcraft CE](https://github.com/mindcraft-ce/mindcraft-ce) packaged as an Astropods agent. One bot joins a Minecraft server
and is told only to survive for as long as it can. Everything else is stock Mindcraft CE with its `survival` base profile.

## Run it

1. Start a Minecraft 1.21.6 server in offline mode with the bot's name on its whitelist. `survival/docker-compose.yml` in
   github.com/Simwar/astro-minecraft is one.
2. Deploy, setting `ANTHROPIC_API_KEY`, and `MINECRAFT_HOST`/`MINECRAFT_PORT` if the server isn't on the same machine.

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `MINECRAFT_HOST`, `MINECRAFT_PORT` | `host.docker.internal`, `25565` | The server |
| `BOT_NAME` | `survivor` | The in-game name. Must be on the whitelist |
| `BOT_MODEL` | `claude-sonnet-4-6` | The Claude model |
| `FAIR_PLAY` | `strict` | `strict`: knows only what it can see. `off`: stock Mindcraft |
| `BOT_VIEW_CAMERA` | `third` | The browser view: `third` follows the bot from behind, `first` is through its eyes |
| `BOT_GOAL` | survive as long as you can | The only instruction the bot gets |
| `ANTHROPIC_API_KEY` | | Required |
| `BOT_USD_PER_DAY` | | Optional daily cap on model spend, in USD. Once reached, the bot's AI stops until the next day and only its reflexes play. Needs `BOT_MODEL_PRICING` |
| `BOT_MODEL_PRICING` | | The model's prices from Anthropic's price list, in USD per million tokens, as JSON: `{"input_per_million":…,"output_per_million":…}`, optionally with `cached_input_per_million` (cache reads) and `cache_write_per_million` |
| `VIEWER_MAX_CONNECTIONS` | `12` | How many pages may watch the browser view at once |

## Traces

Every message the bot handles is one trace, in the OpenTelemetry GenAI conventions (`src/telemetry/tracing.js`):

| Span | Carries |
|---|---|
| `invoke_agent <bot>` (root) | The message as input; what the bot said and which tools it used as output; health, food, position and time of day at the start and end. A death during the turn marks it as an error |
| `chat <model>` | Model, token usage with cache reads and writes, messages, tool definitions, reply |
| `execute_tool <tool>` | Arguments, result, and `minecraft.tool.status`. `failed` and `blocked` are errors |

A death with no turn running gets its own error trace. Set `TRACE_CONTENT=false` to drop prompts, messages and tool arguments.

The `sentinel` companion reads these traces on a schedule and reports findings.
