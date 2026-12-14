#!/bin/sh
# Starts Mindcraft CE as an Astropods agent: one bot that plays survival, configured from the inputs in
# astropods.yml. Works the same under `ast project start` and when deployed.
set -eu

BOT_NAME="${BOT_NAME:-survivor}"
BOT_MODEL="${BOT_MODEL:-claude-sonnet-4-6}"
MC_HOST="${MINECRAFT_HOST:-host.docker.internal}"
MC_PORT="${MINECRAFT_PORT:-25565}"
FAIR_PLAY="${FAIR_PLAY:-strict}"
# The only instruction the bot gets: the default survival profile and prompts do the rest.
GOAL="${BOT_GOAL:-Survive in this world for as long as you can. Use your goal tool now to make that your ongoing goal, then start working on it.}"

echo "[astro] bot=$BOT_NAME model=$BOT_MODEL server=$MC_HOST:$MC_PORT fair_play=$FAIR_PLAY"

# The bot's profile: its name and model. Everything else comes from the survival base profile.
PROFILE=/tmp/astro-survival.json
BOT_NAME="$BOT_NAME" BOT_MODEL="$BOT_MODEL" PROFILE="$PROFILE" node -e '
  require("fs").writeFileSync(process.env.PROFILE, JSON.stringify({
    name: process.env.BOT_NAME,
    model: { api: "anthropic", model: process.env.BOT_MODEL },
  }, null, 2));
'

# MindServer stays on loopback, on a port no platform sidecar uses.
export MINDSERVER_PORT="${MINDSERVER_PORT:-18080}"
export SETTINGS_JSON="$(MC_HOST="$MC_HOST" MC_PORT="$MC_PORT" FAIR_PLAY="$FAIR_PLAY" GOAL="$GOAL" PROFILE="$PROFILE" node -e '
  const e = process.env;
  process.stdout.write(JSON.stringify({
    auto_open_ui: false,
    host: e.MC_HOST,
    port: Number(e.MC_PORT),
    auth: "offline",
    minecraft_version: "1.21.6",
    base_profile: "survival",
    profiles: [e.PROFILE],
    init_message: e.GOAL,
    load_memory: false,
    fair_play: e.FAIR_PLAY,
    chat_ingame: true,
    spawn_timeout: 60,
  }));
')"

# Traces: astro/telemetry.js loads first in this process and in each bot process Mindcraft spawns.
export NODE_OPTIONS="${NODE_OPTIONS:-} --import file:///app/astro/telemetry.js"

# With a survival controller, the supervisor starts and stops Mindcraft with its episodes.
if [ -n "${ARENA_CONTROLLER_URL:-}" ]; then
  exec node astro/supervisor.js
fi
exec node main.js
