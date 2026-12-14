// OpenTelemetry SDK for Astropods. Loaded with NODE_OPTIONS=--import (see astro/start.sh), so it runs
// before Mindcraft in the main process and in every bot process Mindcraft spawns.
//
// Does nothing unless the platform injects OTEL_EXPORTER_OTLP_ENDPOINT. The spans themselves come from
// src/telemetry/tracing.js.
import { NodeTracerProvider, BatchSpanProcessor } from '@opentelemetry/sdk-trace-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';

if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT) {
    const provider = new NodeTracerProvider({
        resource: resourceFromAttributes({
            'service.name': process.env.ASTRO_AGENT_NAME || process.env.OTEL_SERVICE_NAME || 'mindcraft',
            'service.version': process.env.ASTRO_AGENT_BUILD || 'dev',
            ...(process.env.ASTRO_AGENT_BUILD ? { 'astro.agent.version': process.env.ASTRO_AGENT_BUILD } : {}),
        }),
        // Bot processes are stopped with SIGINT and no flush, so export often: at most a second is lost.
        spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter(), { scheduledDelayMillis: 1000 })],
    });
    provider.register();
}
