import { createClient, type ClickHouseClient } from "@clickhouse/client";
import type {
  MetricsResponse,
  StageLatencyMetric,
  TurnWaterfall,
} from "@curious-minds/shared";
import type { FastifyBaseLogger } from "fastify";
import { config, getActiveModels } from "../config.js";

export interface PipelineEventInput {
  sessionId: string;
  turnId: string;
  stage: string;
  provider: string;
  model: string;
  mode?: string;
  language?: string;
  latencyMs: number;
  payloadBytes?: number;
  status: "completed" | "failed" | "skipped";
  errorCode?: string;
}

interface StoredEvent {
  session_id: string;
  turn_id: string;
  stage: string;
  provider: string;
  model: string;
  mode: string;
  language: string;
  latency_ms: number;
  payload_bytes: number;
  status: string;
  error_code: string;
  created_at: string;
}

const MAX_MEMORY_EVENTS = 250;
const memoryEvents: StoredEvent[] = [];

const PIPELINE_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS pipeline_events (
    event_id UUID DEFAULT generateUUIDv4(),
    session_id String,
    turn_id String,
    stage LowCardinality(String),
    provider LowCardinality(String),
    model String,
    mode LowCardinality(String),
    language LowCardinality(String),
    latency_ms UInt32,
    payload_bytes UInt32,
    status LowCardinality(String),
    error_code String DEFAULT '',
    created_at DateTime64(3) DEFAULT now64(3)
) ENGINE = MergeTree()
ORDER BY (created_at, session_id, stage)
`;

let chClient: ClickHouseClient | null = null;
let chReady = false;
let chLogger: FastifyBaseLogger | null = null;

export function isClickHouseConfigured(): boolean {
  return Boolean(config.CLICKHOUSE_URL && config.CLICKHOUSE_PASSWORD);
}

export async function initClickHouse(logger: FastifyBaseLogger): Promise<void> {
  chLogger = logger;

  if (!config.CLICKHOUSE_URL) {
    logger.info("ClickHouse URL not configured; using in-memory telemetry buffer.");
    return;
  }

  if (!config.CLICKHOUSE_PASSWORD) {
    logger.warn(
      "CLICKHOUSE_URL is set but CLICKHOUSE_PASSWORD is missing; using in-memory telemetry buffer until password is provided.",
    );
    return;
  }

  try {
    chClient = createClient({
      url: config.CLICKHOUSE_URL,
      username: config.CLICKHOUSE_USERNAME,
      password: config.CLICKHOUSE_PASSWORD,
      database: config.CLICKHOUSE_DATABASE,
      request_timeout: 5_000,
    });

    await chClient.command({ query: PIPELINE_EVENTS_DDL });
    chReady = true;
    logger.info(
      { database: config.CLICKHOUSE_DATABASE },
      "ClickHouse telemetry initialized (pipeline_events table ready)",
    );
  } catch (err) {
    chReady = false;
    logger.warn(
      { err },
      "ClickHouse initialization failed; continuing non-blocking with in-memory fallback.",
    );
  }
}

export function recordPipelineEvent(input: PipelineEventInput): void {
  const row: StoredEvent = {
    session_id: input.sessionId,
    turn_id: input.turnId,
    stage: input.stage,
    provider: input.provider,
    model: input.model,
    mode: input.mode ?? "unknown",
    language: input.language ?? "en",
    latency_ms: Math.max(0, Math.round(input.latencyMs)),
    payload_bytes: Math.max(0, Math.round(input.payloadBytes ?? 0)),
    status: input.status,
    error_code: input.errorCode ?? "",
    created_at: new Date().toISOString().replace("T", " ").replace("Z", ""),
  };

  memoryEvents.push(row);
  if (memoryEvents.length > MAX_MEMORY_EVENTS) {
    memoryEvents.shift();
  }

  if (!chClient || !chReady) {
    return;
  }

  // Fire-and-forget async insert so telemetry never slows or fails a user turn
  void chClient
    .insert({
      table: "pipeline_events",
      values: [row],
      format: "JSONEachRow",
    })
    .catch((err: unknown) => {
      chLogger?.warn(
        { err, stage: input.stage, turnId: input.turnId },
        "Non-blocking ClickHouse insert failed",
      );
    });
}

function quantile(sortedValues: number[], q: number): number {
  if (sortedValues.length === 0) {
    return 0;
  }
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.floor((sortedValues.length - 1) * q)),
  );
  return sortedValues[index] ?? 0;
}

function buildMetricsFromMemory(configured: boolean): MetricsResponse {
  const uniqueTurns = new Set<string>();
  let failedCount = 0;
  const modeTurnSets = new Map<string, Set<string>>();
  const stageBuckets = new Map<
    string,
    {
      stage: string;
      provider: string;
      model: string;
      latencies: number[];
      failed: number;
    }
  >();
  const turnsMap = new Map<string, TurnWaterfall>();

  for (const ev of memoryEvents) {
    uniqueTurns.add(ev.turn_id);
    if (ev.status === "failed") {
      failedCount += 1;
    }

    if (ev.mode && ev.mode !== "unknown") {
      let set = modeTurnSets.get(ev.mode);
      if (!set) {
        set = new Set<string>();
        modeTurnSets.set(ev.mode, set);
      }
      set.add(ev.turn_id);
    }

    const bucketKey = `${ev.stage}|${ev.provider}|${ev.model}`;
    let bucket = stageBuckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        stage: ev.stage,
        provider: ev.provider,
        model: ev.model,
        latencies: [],
        failed: 0,
      };
      stageBuckets.set(bucketKey, bucket);
    }
    bucket.latencies.push(ev.latency_ms);
    if (ev.status === "failed") {
      bucket.failed += 1;
    }

    let turn = turnsMap.get(ev.turn_id);
    if (!turn) {
      turn = {
        turnId: ev.turn_id,
        sessionId: ev.session_id,
        mode: ev.mode,
        language: ev.language,
        startedAt: ev.created_at,
        spans: [],
      };
      turnsMap.set(ev.turn_id, turn);
    }
    if (ev.mode !== "unknown" && turn.mode === "unknown") {
      turn.mode = ev.mode;
    }
    turn.spans.push({
      stage: ev.stage,
      provider: ev.provider,
      model: ev.model,
      latencyMs: ev.latency_ms,
      status: ev.status,
      createdAt: ev.created_at,
    });
  }

  const modeBreakdown: Record<string, number> = {};
  for (const [mode, set] of modeTurnSets) {
    modeBreakdown[mode] = set.size;
  }

  const stageLatencies: StageLatencyMetric[] = Array.from(
    stageBuckets.values(),
  )
    .map((bucket) => {
      const sorted = [...bucket.latencies].sort((a, b) => a - b);
      return {
        stage: bucket.stage,
        provider: bucket.provider,
        model: bucket.model,
        count: sorted.length,
        p50Ms: Math.round(quantile(sorted, 0.5)),
        p95Ms: Math.round(quantile(sorted, 0.95)),
        errorRate: sorted.length > 0 ? bucket.failed / sorted.length : 0,
      };
    })
    .sort((a, b) => b.count - a.count);

  const recentTurns = Array.from(turnsMap.values())
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, 20);

  return {
    configured,
    totalExplorations: uniqueTurns.size,
    errorRate: memoryEvents.length > 0 ? failedCount / memoryEvents.length : 0,
    modeBreakdown,
    stageLatencies,
    recentTurns,
    models: getActiveModels(),
  };
}

interface SummaryRow {
  total_explorations: string | number;
  total_events: string | number;
  failed_events: string | number;
}

interface ModeRow {
  mode: string;
  count: string | number;
}

interface StageLatencyRow {
  stage: string;
  provider: string;
  model: string;
  count: string | number;
  p50_ms: string | number;
  p95_ms: string | number;
  error_rate: string | number;
}

interface RecentSpanRow {
  turn_id: string;
  session_id: string;
  mode: string;
  language: string;
  stage: string;
  provider: string;
  model: string;
  latency_ms: string | number;
  status: string;
  created_at: string;
}

export async function getMetricsSnapshot(): Promise<MetricsResponse> {
  if (!chClient || !chReady) {
    return buildMetricsFromMemory(false);
  }

  try {
    const [summaryRes, modeRes, stageRes, spansRes] = await Promise.all([
      chClient.query({
        query: `
          SELECT
            uniqExact(turn_id) AS total_explorations,
            count() AS total_events,
            countIf(status = 'failed') AS failed_events
          FROM pipeline_events
        `,
        format: "JSONEachRow",
      }),
      chClient.query({
        query: `
          SELECT mode, uniqExact(turn_id) AS count
          FROM pipeline_events
          WHERE mode != '' AND mode != 'unknown'
          GROUP BY mode
        `,
        format: "JSONEachRow",
      }),
      chClient.query({
        query: `
          SELECT
            stage,
            provider,
            model,
            count() AS count,
            round(quantile(0.5)(latency_ms)) AS p50_ms,
            round(quantile(0.95)(latency_ms)) AS p95_ms,
            if(count() > 0, countIf(status = 'failed') / count(), 0) AS error_rate
          FROM pipeline_events
          GROUP BY stage, provider, model
          ORDER BY count DESC
          LIMIT 30
        `,
        format: "JSONEachRow",
      }),
      chClient.query({
        query: `
          SELECT
            turn_id,
            session_id,
            mode,
            language,
            stage,
            provider,
            model,
            latency_ms,
            status,
            toString(created_at) AS created_at
          FROM pipeline_events
          WHERE turn_id IN (
            SELECT turn_id
            FROM pipeline_events
            GROUP BY turn_id
            ORDER BY max(created_at) DESC
            LIMIT 20
          )
          ORDER BY created_at ASC
        `,
        format: "JSONEachRow",
      }),
    ]);

    const [summaryRows, modeRows, stageRows, spanRows] = await Promise.all([
      summaryRes.json<SummaryRow>(),
      modeRes.json<ModeRow>(),
      stageRes.json<StageLatencyRow>(),
      spansRes.json<RecentSpanRow>(),
    ]);

    const summary = summaryRows[0];
    const totalExplorations = Number(summary?.total_explorations ?? 0);
    const totalEvents = Number(summary?.total_events ?? 0);
    const failedEvents = Number(summary?.failed_events ?? 0);

    const modeBreakdown: Record<string, number> = {};
    for (const row of modeRows) {
      modeBreakdown[row.mode] = Number(row.count ?? 0);
    }

    const stageLatencies: StageLatencyMetric[] = stageRows.map((row) => ({
      stage: row.stage,
      provider: row.provider,
      model: row.model,
      count: Number(row.count ?? 0),
      p50Ms: Math.max(0, Number(row.p50_ms ?? 0)),
      p95Ms: Math.max(0, Number(row.p95_ms ?? 0)),
      errorRate: Math.min(1, Math.max(0, Number(row.error_rate ?? 0))),
    }));

    const turnsMap = new Map<string, TurnWaterfall>();
    for (const row of spanRows) {
      let turn = turnsMap.get(row.turn_id);
      if (!turn) {
        turn = {
          turnId: row.turn_id,
          sessionId: row.session_id,
          mode: row.mode,
          language: row.language,
          startedAt: row.created_at,
          spans: [],
        };
        turnsMap.set(row.turn_id, turn);
      }
      if (row.mode !== "unknown" && turn.mode === "unknown") {
        turn.mode = row.mode;
      }
      turn.spans.push({
        stage: row.stage,
        provider: row.provider,
        model: row.model,
        latencyMs: Math.max(0, Number(row.latency_ms ?? 0)),
        status: row.status,
        createdAt: row.created_at,
      });
    }

    const recentTurns = Array.from(turnsMap.values())
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, 20);

    return {
      configured: true,
      totalExplorations,
      errorRate: totalEvents > 0 ? failedEvents / totalEvents : 0,
      modeBreakdown,
      stageLatencies,
      recentTurns,
      models: getActiveModels(),
    };
  } catch (err) {
    chLogger?.warn(
      { err },
      "ClickHouse metrics query failed; falling back to in-memory telemetry buffer.",
    );
    return buildMetricsFromMemory(true);
  }
}

export async function closeClickHouse(): Promise<void> {
  if (chClient) {
    await chClient.close();
    chClient = null;
    chReady = false;
  }
}
