// OpenTelemetry tracing for Mindcraft, in the OTel GenAI conventions.
//
// Depends on @opentelemetry/api only. Without a registered tracer provider (see astro/telemetry.js)
// every call here is a no-op, so stock Mindcraft behaves exactly as before.
//
// The shape of a trace:
//
//   invoke_agent <bot>            one trace per handled message: a player's chat, a system event, or a
//   ├─ chat <model>               self-prompt step. Root span, with the message as input and what the bot
//   ├─ execute_tool <tool>        said and did as output. A death during the turn marks it as an error.
//   └─ ...
//
// Set TRACE_CONTENT=false to drop prompts, messages, tool arguments and results from spans.
import { AsyncLocalStorage } from 'node:async_hooks';
import { trace, context, SpanStatusCode } from '@opentelemetry/api';

const tracer = trace.getTracer('mindcraft');
const turns = new AsyncLocalStorage();
const recordContent = process.env.TRACE_CONTENT !== 'false';
const MAX_TEXT = 16_000;
const MAX_JSON = 48_000;

function baseAttributes() {
    const attrs = {};
    if (process.env.ASTRO_AGENT_BUILD) attrs['astro.agent.version'] = process.env.ASTRO_AGENT_BUILD;
    return attrs;
}

function clip(text, max = MAX_TEXT) {
    if (typeof text !== 'string') text = text == null ? '' : String(text);
    return text.length > max ? `${text.slice(0, max)}…[truncated ${text.length - max} chars]` : text;
}

function safeJson(value) {
    try { return JSON.stringify(value); } catch { return '"[unserializable]"'; }
}

function setContent(span, key, value) {
    if (!recordContent || value == null || value === '') return;
    span.setAttribute(key, typeof value === 'string' ? clip(value) : clip(safeJson(value), MAX_JSON));
}

function botState(agent) {
    const bot = agent?.bot;
    if (!bot?.entity) return {};
    const pos = bot.entity.position;
    const attrs = {};
    if (Number.isFinite(bot.health)) attrs['minecraft.health'] = bot.health;
    if (Number.isFinite(bot.food)) attrs['minecraft.food'] = bot.food;
    if (pos) attrs['minecraft.position'] = `${pos.x.toFixed(1)}, ${pos.y.toFixed(1)}, ${pos.z.toFixed(1)}`;
    if (bot.game?.dimension) attrs['minecraft.dimension'] = String(bot.game.dimension);
    if (Number.isFinite(bot.time?.timeOfDay)) {
        attrs['minecraft.time_of_day'] = bot.time.timeOfDay;
        attrs['minecraft.is_day'] = Boolean(bot.time.isDay);
    }
    return attrs;
}

function withPrefix(attrs, prefix) {
    return Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.replace('minecraft.', prefix), v]));
}

// ---- Turns -----------------------------------------------------------------------------------------

/**
 * Wraps agent.handleMessage so each handled message becomes the root of its own trace, and records what
 * the bot says in chat during it. Call once, before the bot handles any message.
 */
export function instrumentAgent(agent) {
    if (agent.__tracingInstalled) return;
    agent.__tracingInstalled = true;
    agent.__activeTurns = new Set();
    const sessionId = `${agent.name}-${new Date().toISOString()}`;

    const handleMessage = agent.handleMessage.bind(agent);
    agent.handleMessage = (source, message, maxResponses = null) => {
        if (!source || !message) return handleMessage(source, message, maxResponses);
        return traceTurn(agent, sessionId, source, message, () => handleMessage(source, message, maxResponses));
    };

    const openChat = agent.openChat.bind(agent);
    agent.openChat = (message) => {
        turns.getStore()?.said.push(String(message));
        return openChat(message);
    };
}

function traceTurn(agent, sessionId, source, message, run) {
    const selfPrompt = source === 'system' || source === agent.name;
    const attributes = {
        ...baseAttributes(),
        'gen_ai.operation.name': 'invoke_agent',
        'gen_ai.agent.name': agent.name,
        'session.id': sessionId,
        'langfuse.trace.name': `${agent.name} ${selfPrompt ? (source === 'system' ? 'system event' : 'self-prompt') : 'chat'}`,
        'minecraft.turn.source': String(source),
        ...botState(agent),
    };
    // A new root: the self-prompter's loop starts inside a turn, and must not nest every later turn under it.
    return tracer.startActiveSpan(`invoke_agent ${agent.name}`, { root: true, attributes }, async (span) => {
        const turn = { span, said: [], tools: [], died: false };
        agent.__activeTurns.add(turn);
        setContent(span, 'input.value', `${source}: ${message}`);
        try {
            return await turns.run(turn, run);
        } catch (error) {
            span.recordException(error);
            span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
            throw error;
        } finally {
            agent.__activeTurns.delete(turn);
            span.setAttributes(withPrefix(botState(agent), 'minecraft.end.'));
            const output = [
                turn.said.join('\n'),
                turn.tools.length ? `[tools: ${turn.tools.join(', ')}]` : '',
            ].filter(Boolean).join('\n');
            setContent(span, 'output.value', output || '[no reply, no tools]');
            span.end();
        }
    });
}

/**
 * Records a death: every turn running at that moment is marked as an error with the death message. With
 * none running, the death gets its own error trace.
 */
export function recordDeath(agent, message, position, dimension) {
    const attrs = {
        'minecraft.death.message': String(message),
        'minecraft.dimension': String(dimension ?? ''),
    };
    if (position) attrs['minecraft.death.position'] = `${position.x.toFixed(1)}, ${position.y.toFixed(1)}, ${position.z.toFixed(1)}`;
    const active = agent.__activeTurns ? [...agent.__activeTurns] : [];
    for (const turn of active) {
        turn.died = true;
        turn.span.addEvent('minecraft.death', attrs);
        turn.span.setStatus({ code: SpanStatusCode.ERROR, message: `Bot died: ${message}` });
    }
    if (active.length) return;
    const span = tracer.startSpan(`invoke_agent ${agent.name}`, {
        root: true,
        attributes: {
            ...baseAttributes(),
            'gen_ai.operation.name': 'invoke_agent',
            'gen_ai.agent.name': agent.name,
            'langfuse.trace.name': `${agent.name} death`,
            'minecraft.turn.source': 'death',
            ...attrs,
        },
    });
    setContent(span, 'input.value', `death: ${message}`);
    setContent(span, 'output.value', 'The bot died outside any turn.');
    span.setStatus({ code: SpanStatusCode.ERROR, message: `Bot died: ${message}` });
    span.end();
}

let lastModelError = null;

/**
 * Records that the bot gave up its self-prompted goal, as an error trace of its own: the bot stays idle
 * after it, so nothing else would show it. Carries the last model error of the minute before, if any.
 */
export function recordGoalStopped(agent, goal, reason) {
    const recentError = lastModelError && Date.now() - lastModelError.at < 60_000 ? lastModelError.message : null;
    const span = tracer.startSpan(`invoke_agent ${agent.name}`, {
        root: true,
        attributes: {
            ...baseAttributes(),
            'gen_ai.operation.name': 'invoke_agent',
            'gen_ai.agent.name': agent.name,
            'langfuse.trace.name': `${agent.name} goal stopped`,
            'minecraft.turn.source': 'self_prompter',
            'minecraft.goal.stopped_reason': String(reason),
            ...(recentError ? { 'minecraft.last_model_error': clip(recentError, 500) } : {}),
            ...botState(agent),
        },
    });
    setContent(span, 'input.value', `goal: ${goal}`);
    setContent(span, 'output.value', recentError ? `${reason} Last model error: ${recentError}` : reason);
    span.setStatus({ code: SpanStatusCode.ERROR, message: clip(`Goal stopped: ${reason}`, 500) });
    span.end();
}

// ---- Tools -----------------------------------------------------------------------------------------

/** Starts an execute_tool span for one tool call. End it with endToolSpan. */
export function startToolSpan(name, args, callId) {
    const toolName = String(name).replace(/^!/, '');
    turns.getStore()?.tools.push(toolName);
    const span = tracer.startSpan(`execute_tool ${toolName}`, {
        attributes: {
            ...baseAttributes(),
            'gen_ai.operation.name': 'execute_tool',
            'gen_ai.tool.name': toolName,
            ...(callId ? { 'gen_ai.tool.call.id': String(callId) } : {}),
        },
    }, context.active());
    if (args !== undefined) {
        setContent(span, 'gen_ai.tool.call.arguments', args);
        setContent(span, 'input.value', args);
    }
    return span;
}

const ERROR_STATUSES = new Set(['failed', 'blocked']);

/**
 * Ends a tool span. status is the tool result's status (ok, partial, failed, blocked, cancelled):
 * failed and blocked mark the span as an error; partial and cancelled are kept as minecraft.tool.status.
 */
export function endToolSpan(span, { status = 'ok', text = '', error = null } = {}) {
    if (!span) return;
    setContent(span, 'gen_ai.tool.call.result', text);
    setContent(span, 'output.value', text);
    span.setAttribute('minecraft.tool.status', String(status));
    if (error) span.recordException(error);
    if (error || ERROR_STATUSES.has(status)) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: clip(`${status}: ${error?.message ?? text}`, 500) });
    }
    span.end();
}

/** Traces one legacy !command: run() performs it and returns its result text. */
export async function traceCommand(commandName, message, run) {
    const span = startToolSpan(commandName || 'unknown_command', message);
    try {
        const result = await run();
        endToolSpan(span, { status: 'ok', text: typeof result === 'string' ? result : safeJson(result ?? '') });
        return result;
    } catch (error) {
        endToolSpan(span, { status: 'failed', error });
        throw error;
    }
}

// ---- Model calls -----------------------------------------------------------------------------------

function textOf(content) {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content.filter((b) => b?.type === 'text').map((b) => b.text).join('\n');
}

function toParts(content) {
    if (typeof content === 'string') return [{ type: 'text', content }];
    if (!Array.isArray(content)) return [];
    return content.map((b) => {
        if (b?.type === 'text') return { type: 'text', content: b.text };
        if (b?.type === 'tool_use') return { type: 'tool_call', id: b.id, name: b.name, arguments: b.input };
        if (b?.type === 'tool_result') return { type: 'tool_call_response', id: b.tool_use_id, response: typeof b.content === 'string' ? b.content : textOf(b.content) };
        if (b?.type === 'image') return { type: 'text', content: '[image]' };
        return { type: String(b?.type ?? 'unknown') };
    });
}

// The newest messages that fit, so a long history keeps the turn the model is answering.
function fitMessages(messages) {
    const converted = (messages || []).map((m) => ({ role: m.role, parts: toParts(m.content) }));
    let start = 0;
    while (start < converted.length - 1 && safeJson(converted.slice(start)).length > MAX_JSON) start++;
    const kept = converted.slice(start);
    if (start > 0) kept.unshift({ role: 'system', parts: [{ type: 'text', content: `[${start} earlier messages omitted]` }] });
    return kept;
}

/**
 * Wraps an Anthropic client's messages.create so every request becomes a chat span under the active
 * turn: model, token usage with cache reads and writes, messages, tool definitions and the reply.
 */
export function instrumentAnthropic(client) {
    const messages = client?.messages;
    if (!messages || messages.__tracingInstalled) return client;
    messages.__tracingInstalled = true;
    const create = messages.create.bind(messages);
    messages.create = (body, options) => {
        const model = body?.model ?? 'unknown';
        const span = tracer.startSpan(`chat ${model}`, {
            attributes: {
                ...baseAttributes(),
                'gen_ai.operation.name': 'chat',
                'gen_ai.provider.name': 'anthropic',
                'gen_ai.request.model': model,
                ...(body?.max_tokens ? { 'gen_ai.request.max_tokens': body.max_tokens } : {}),
            },
        }, context.active());
        if (body?.system) setContent(span, 'gen_ai.system_instructions', toParts(body.system));
        setContent(span, 'gen_ai.input.messages', fitMessages(body?.messages));
        if (body?.tools?.length) {
            setContent(span, 'gen_ai.tool.definitions', body.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema })));
        }
        let promise;
        try {
            promise = create(body, options);
        } catch (error) {
            span.recordException(error);
            span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
            span.end();
            throw error;
        }
        if (body?.stream) {
            promise.then(() => span.end(), (error) => { span.recordException(error); span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message }); span.end(); });
            return promise;
        }
        promise.then((resp) => {
            const usage = resp?.usage ?? {};
            const read = usage.cache_read_input_tokens ?? 0;
            const write = usage.cache_creation_input_tokens ?? 0;
            span.setAttributes({
                'gen_ai.response.model': resp?.model ?? model,
                ...(resp?.id ? { 'gen_ai.response.id': resp.id } : {}),
                // GenAI conventions count cached tokens inside input_tokens; Anthropic reports them apart.
                'gen_ai.usage.input_tokens': (usage.input_tokens ?? 0) + read + write,
                'gen_ai.usage.output_tokens': usage.output_tokens ?? 0,
                ...(read ? { 'gen_ai.usage.cache_read.input_tokens': read } : {}),
                ...(write ? { 'gen_ai.usage.cache_creation.input_tokens': write } : {}),
                ...(resp?.stop_reason ? { 'gen_ai.response.finish_reasons': [resp.stop_reason] } : {}),
            });
            setContent(span, 'gen_ai.output.messages', [{ role: 'assistant', parts: toParts(resp?.content), finish_reason: resp?.stop_reason }]);
            span.end();
        }, (error) => {
            lastModelError = { message: String(error?.message ?? error), at: Date.now() };
            span.recordException(error);
            span.setStatus({ code: SpanStatusCode.ERROR, message: error?.message });
            span.end();
        });
        return promise;
    };
    return client;
}
