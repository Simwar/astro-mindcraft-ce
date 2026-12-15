#!/bin/sh
# Starts Mindcraft CE as an Astropods agent: one bot that plays survival, configured from the inputs in
# astropods.yml. Works the same under `ast project start` and when deployed.
set -eu

# The Minecraft server inside this deployment (knowledge container "minecraft"), unless MINECRAFT_HOST names
# another. Its one port serves the game and the survival controller's API.
if [ -n "${KNOWLEDGE_MINECRAFT_HOST:-}" ] && [ -z "${MINECRAFT_HOST:-}" ]; then
  MINECRAFT_HOST="$KNOWLEDGE_MINECRAFT_HOST"
  MINECRAFT_PORT="${KNOWLEDGE_MINECRAFT_PORT:-25565}"
  ARENA_CONTROLLER_URL="${ARENA_CONTROLLER_URL:-http://$MINECRAFT_HOST:$MINECRAFT_PORT}"
  export ARENA_CONTROLLER_URL
  export TIMER_PROXY_PORT="${TIMER_PROXY_PORT:-8080}"
fi

BOT_NAME="${BOT_NAME:-survivor}"
BOT_MODEL="${BOT_MODEL:-${MODEL_DEFAULT:-claude-sonnet-5-5}}"
# The AI Gateway (injected by the platform) unless ANTHROPIC_API_KEY is set, which calls Anthropic directly.
MODEL_URL=""
if [ -z "${ANTHROPIC_API_KEY:-}" ] && [ -n "${ASTRO_GATEWAY_URL:-}" ]; then
  MODEL_URL="${ASTRO_GATEWAY_URL%/}/anthropic"
  # The gateway names Claude models "bedrock/<model>".
  case "$BOT_MODEL" in bedrock/*) ;; *) BOT_MODEL="bedrock/$BOT_MODEL" ;; esac
  export ANTHROPIC_API_KEY="${ASTRO_GATEWAY_API_KEY:-}"
else
  # Anthropic's own API takes the bare model name.
  BOT_MODEL="${BOT_MODEL#bedrock/}"
fi
MC_HOST="${MINECRAFT_HOST:-host.docker.internal}"
MC_PORT="${MINECRAFT_PORT:-25565}"
FAIR_PLAY="${FAIR_PLAY:-strict}"
# The only instruction the bot gets: the default survival profile and prompts do the rest.
GOAL="${BOT_GOAL:-Survive in this world for as long as you can. Use your goal tool now to make that your ongoing goal, then start working on it.}"

echo "[astro] bot=$BOT_NAME model=$BOT_MODEL via=${MODEL_URL:-anthropic} server=$MC_HOST:$MC_PORT fair_play=$FAIR_PLAY"

# The bot's profile: its name and model. Everything else comes from the survival base profile.
PROFILE=/tmp/astro-survival.json
BOT_NAME="$BOT_NAME" BOT_MODEL="$BOT_MODEL" MODEL_URL="$MODEL_URL" PROFILE="$PROFILE" node -e '
  require("fs").writeFileSync(process.env.PROFILE, JSON.stringify({
    name: process.env.BOT_NAME,
    model: { api: "anthropic", model: process.env.BOT_MODEL, ...(process.env.MODEL_URL ? { url: process.env.MODEL_URL } : {}) },
  }, null, 2));
'

# MindServer stays on loopback, on a port no platform sidecar uses.
export MINDSERVER_PORT="${MINDSERVER_PORT:-18080}"
export SETTINGS_JSON="$(MC_HOST="$MC_HOST" MC_PORT="$MC_PORT" FAIR_PLAY="$FAIR_PLAY" GOAL="$GOAL" PROFILE="$PROFILE" BOT_VIEW="${BOT_VIEW:-true}" BOT_VIEW_CAMERA="${BOT_VIEW_CAMERA:-third}" node -e '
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
    // The bot in a browser, on port 3000 (rendered by the browser): followed from behind, or through its eyes.
    render_bot_view: e.BOT_VIEW !== "false",
    render_bot_view_camera: e.BOT_VIEW_CAMERA === "first" ? "first" : "third",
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
