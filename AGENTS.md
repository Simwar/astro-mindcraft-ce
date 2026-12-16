# Notes for coding agents

This is [Mindcraft CE](https://github.com/mindcraft-ce/mindcraft-ce) packaged as an Astropods agent: a Claude bot that plays
Minecraft survival (see `AGENT.md`). Most changes here fix a finding that the sentinel filed from the bot's traces.

## Set up in a sandbox (about 20 seconds)

```sh
npm ci --ignore-scripts --no-audit --no-fund
npx --no-install patch-package
```

Don't run a plain `npm install` or `npm ci`. Their install scripts build native modules (`canvas`, `gl`), which takes many
minutes and runs past sandbox time limits. `patch-package` applies the repository's dependency patches (`patches/`), which
the install script would otherwise apply.

## Test (about 35 seconds)

```sh
npm test                                   # every test
node --test tests/<name>.test.js           # one file
```

Without the native builds, five files fail on a missing `canvas.node`: `agent_lifecycle`, `agent_mode_compatibility`,
`chat_pieces`, `native_tools` and `native_vision`. Those failures are expected in a sandbox; any other failure is real.

## Where things are

| What | Where |
|---|---|
| The system prompt this deployment uses (native tool calling) | `profiles/defaults/tools/conversing.xml`. It ships on every model request, so keep additions short |
| Profiles: modes, the survival base profile | `profiles/defaults/_default.json`, `profiles/defaults/survival.json` |
| Tools the model calls | `src/agent/commands/` (`tool_registry.js`, `actions.js`, `queries.js`) |
| What the tools do in the game | `src/agent/library/` (`skills.js`, `world.js`, `mining.js`) |
| Traces | `src/telemetry/tracing.js` |
| Astropods packaging | `astro/` (`start.sh`, `supervisor.js`), `astropods.yml`, `astropods.deploy.yml` |

Every push to `main` builds and redeploys the bot, so keep `main` green. Prefer a prompt or profile change when it fixes the
finding: code under `src/` drifts from upstream Mindcraft CE.

## Pull requests

- One finding per pull request, with the smallest change that fixes it.
- Write `Fixes #<issue>` in the description, so the issue closes on merge and the Survival Factory links the two.
- Say what you verified: the tests you ran, and their result.
