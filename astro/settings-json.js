// Mindcraft's settings for the Astropods bot (astro/start.sh puts them in SETTINGS_JSON), from its env.
//
// BOT_USD_PER_DAY caps what the bot's model calls cost in a day (Mindcraft's usage_budget.usd_per_day). It
// needs BOT_MODEL_PRICING, the model's prices from Anthropic's price list in USD per million tokens, as JSON:
//   {"input_per_million":…,"output_per_million":…,"cached_input_per_million":…,"cache_write_per_million":…}
// (the last two optional: cache reads and writes are then priced as plain input).
// Anthropic's replies carry token counts but no cost, and without prices Mindcraft stops the bot's AI after
// its first call. So one without the other is refused here, before the bot starts.
const e = process.env;

function budget() {
    if (!e.BOT_USD_PER_DAY) return {};
    const usd = Number(e.BOT_USD_PER_DAY);
    if (!Number.isFinite(usd) || usd <= 0) throw new Error(`BOT_USD_PER_DAY must be a number of dollars above 0, not "${e.BOT_USD_PER_DAY}"`);
    let pricing;
    try {
        pricing = JSON.parse(e.BOT_MODEL_PRICING || '');
    } catch {
        throw new Error('BOT_USD_PER_DAY needs BOT_MODEL_PRICING, the model\'s prices in USD per million tokens as JSON: {"input_per_million":…,"output_per_million":…}');
    }
    const price = (key, required) => {
        const n = pricing?.[key];
        if (n === undefined && !required) return {};
        if (!Number.isFinite(n) || n < 0) throw new Error(`BOT_MODEL_PRICING.${key} must be a number of dollars per million tokens`);
        return { [key]: n };
    };
    return {
        usage_budget: { usd_per_session: null, usd_per_day: usd, tokens_per_hour: null },
        model_pricing: {
            ...price('input_per_million', true),
            ...price('output_per_million', true),
            ...price('cached_input_per_million', false),
            ...price('cache_write_per_million', false),
        },
    };
}

let settings;
try {
    settings = {
        auto_open_ui: false,
        host: e.MC_HOST,
        port: Number(e.MC_PORT),
        auth: 'offline',
        minecraft_version: '1.21.6',
        base_profile: 'survival',
        profiles: [e.PROFILE],
        init_message: e.GOAL,
        load_memory: false,
        fair_play: e.FAIR_PLAY,
        chat_ingame: true,
        // The bot in a browser, on port 3000 (rendered by the browser): followed from behind, or through its eyes.
        render_bot_view: e.BOT_VIEW !== 'false',
        render_bot_view_camera: e.BOT_VIEW_CAMERA === 'first' ? 'first' : 'third',
        spawn_timeout: 60,
        ...budget(),
    };
} catch (error) {
    console.error(`[astro] ${error.message}`);
    process.exit(1);
}
process.stdout.write(JSON.stringify(settings));
