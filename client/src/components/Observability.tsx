import {
  MetricsResponseSchema,
  type MetricsResponse,
  type StageModels,
} from "@curious-minds/shared";
import { useCallback, useEffect, useState } from "react";

export interface ObservabilityProps {
  sessionId: string | null;
  models: StageModels | null;
}

const STAGE_COLORS: Record<string, string> = {
  vision: "#4f6ef7",
  asr: "#0ea5e9",
  planner: "#7c4dff",
  tts: "#10b981",
  tavily: "#f59e0b",
  espresso: "#ff7a59",
  html5: "#ec4899",
  followup: "#14b8a6",
};

function getStageColor(stage: string): string {
  return STAGE_COLORS[stage] ?? "#64748b";
}

function formatMs(ms: number): string {
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)}s`;
  }
  return `${Math.round(ms)}ms`;
}

export function Observability({ sessionId, models }: ObservabilityProps) {
  const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const fetchMetrics = useCallback(async (signal?: AbortSignal) => {
    setError(null);
    try {
      const response = await fetch("/api/metrics", { signal });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const json: unknown = await response.json();
      const parsed = MetricsResponseSchema.safeParse(json);
      if (!parsed.success) {
        throw new Error("Invalid metrics payload");
      }
      setMetrics(parsed.data);
      setLastUpdated(new Date().toLocaleTimeString());
    } catch (err) {
      if (signal?.aborted) {
        return;
      }
      setError(err instanceof Error ? err.message : "Failed to load metrics");
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void fetchMetrics(controller.signal);

    if (!autoRefresh) {
      return () => {
        controller.abort();
      };
    }

    const interval = setInterval(() => {
      void fetchMetrics(controller.signal);
    }, 5_000);

    return () => {
      clearInterval(interval);
      controller.abort();
    };
  }, [autoRefresh, fetchMetrics]);

  const activeModels = models ?? metrics?.models ?? null;
  const maxStageP95 = Math.max(
    1,
    ...(metrics?.stageLatencies.map((item) => Math.max(item.p95Ms, item.p50Ms)) ??
      [1]),
  );
  const totalModes = Math.max(
    1,
    Object.values(metrics?.modeBreakdown ?? {}).reduce(
      (sum, count) => sum + count,
      0,
    ),
  );

  return (
    <main className="observability-layout">
      <section className="obs-card obs-header-card">
        <div className="obs-header-row">
          <div>
            <h2>ClickHouse Observability</h2>
            <p className="muted session-line">
              Session: <code>{sessionId ?? "connecting..."}</code>
              {lastUpdated ? ` · Updated ${lastUpdated}` : ""}
            </p>
          </div>
          <div className="obs-actions">
            <button
              type="button"
              className={`obs-btn ${autoRefresh ? "obs-btn-active" : ""}`}
              onClick={() => setAutoRefresh((prev) => !prev)}
            >
              {autoRefresh ? "Live: ON" : "Live: OFF"}
            </button>
            <button
              type="button"
              className="obs-btn"
              onClick={() => {
                setLoading(true);
                void fetchMetrics();
              }}
            >
              Refresh
            </button>
          </div>
        </div>

        {error ? (
          <p className="obs-error">Could not load metrics: {error}</p>
        ) : null}

        {metrics ? (
          <div className="metrics-summary">
            <div className="metric-tile">
              <span className="metric-label">Telemetry Backend</span>
              <strong>
                {metrics.configured
                  ? "ClickHouse Cloud"
                  : "In-Memory Fallback"}
              </strong>
            </div>
            <div className="metric-tile">
              <span className="metric-label">Total Explorations</span>
              <strong>{metrics.totalExplorations}</strong>
            </div>
            <div className="metric-tile">
              <span className="metric-label">Error Rate</span>
              <strong>{(metrics.errorRate * 100).toFixed(1)}%</strong>
            </div>
            <div className="metric-tile">
              <span className="metric-label">Tracked Stages</span>
              <strong>{metrics.stageLatencies.length}</strong>
            </div>
          </div>
        ) : loading ? (
          <p className="muted">Loading telemetry...</p>
        ) : null}
      </section>

      <section className="obs-card">
        <h3>Active Gemini Per-Stage Models</h3>
        <div className="model-grid">
          {activeModels ? (
            Object.entries(activeModels).map(([stage, modelName]) => (
              <div key={stage} className="model-tile">
                <span className="model-stage">{stage}</span>
                <code>{modelName}</code>
              </div>
            ))
          ) : (
            <p className="muted">Waiting for session model map...</p>
          )}
        </div>
      </section>

      <section className="obs-card">
        <h3>Experience Mode Breakdown</h3>
        {metrics && Object.keys(metrics.modeBreakdown).length > 0 ? (
          <div className="mode-bars">
            {Object.entries(metrics.modeBreakdown).map(([mode, count]) => {
              const pct = Math.round((count / totalModes) * 100);
              return (
                <div key={mode} className="mode-bar-row">
                  <div className="mode-bar-meta">
                    <strong className="mode-name">{mode}</strong>
                    <span>
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="bar-track">
                    <div
                      className="bar-fill"
                      style={{
                        width: `${Math.max(6, pct)}%`,
                        background:
                          mode === "xray"
                            ? "#4f6ef7"
                            : mode === "doodle"
                              ? "#ff7a59"
                              : "#7c4dff",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="muted">
            No explorations logged yet — try a sample photo or ask a question!
          </p>
        )}
      </section>

      <section className="obs-card">
        <h3>Per-Stage Latency (p50 vs p95)</h3>
        {metrics && metrics.stageLatencies.length > 0 ? (
          <div className="latency-list">
            {metrics.stageLatencies.map((row) => {
              const p50Pct = Math.max(
                4,
                Math.round((row.p50Ms / maxStageP95) * 100),
              );
              const p95Pct = Math.max(
                4,
                Math.round((row.p95Ms / maxStageP95) * 100),
              );
              const color = getStageColor(row.stage);
              return (
                <div
                  key={`${row.stage}-${row.provider}-${row.model}`}
                  className="latency-row"
                >
                  <div className="latency-head">
                    <div className="latency-title">
                      <span
                        className="stage-swatch"
                        style={{ background: color }}
                      />
                      <strong>{row.stage}</strong>
                      <span className="provider-pill">{row.provider}</span>
                      <code className="model-code">{row.model}</code>
                    </div>
                    <div className="latency-nums">
                      <span>n={row.count}</span>
                      <span>p50 {formatMs(row.p50Ms)}</span>
                      <span>p95 {formatMs(row.p95Ms)}</span>
                      {row.errorRate > 0 ? (
                        <span className="err-badge">
                          {(row.errorRate * 100).toFixed(0)}% err
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="bar-track bar-track-tall">
                    <div
                      className="bar-fill-p95"
                      style={{ width: `${p95Pct}%`, background: `${color}44` }}
                    />
                    <div
                      className="bar-fill-p50"
                      style={{ width: `${p50Pct}%`, background: color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="muted">
            Stage latency percentiles appear here as soon as turns execute.
          </p>
        )}
      </section>

      <section className="obs-card">
        <h3>Recent Turn Waterfalls (Last 20)</h3>
        {metrics && metrics.recentTurns.length > 0 ? (
          <div className="waterfall-list">
            {metrics.recentTurns.map((turn) => {
              const totalMs = Math.max(
                1,
                turn.spans.reduce((acc, s) => acc + Math.max(1, s.latencyMs), 0),
              );
              return (
                <article key={turn.turnId} className="waterfall-card">
                  <div className="waterfall-head">
                    <div className="waterfall-meta">
                      <code>{turn.turnId.slice(0, 8)}</code>
                      <span className="mode-pill">{turn.mode}</span>
                      <span className="muted">{turn.startedAt}</span>
                    </div>
                    <strong>{formatMs(totalMs)}</strong>
                  </div>
                  <div className="waterfall-spans">
                    {turn.spans.map((span, idx) => {
                      const pct = Math.max(
                        8,
                        Math.round((Math.max(1, span.latencyMs) / totalMs) * 100),
                      );
                      return (
                        <div
                          key={`${turn.turnId}-${span.stage}-${idx}`}
                          className="waterfall-span-row"
                        >
                          <span className="span-label">
                            {span.stage}
                            <small>{span.model}</small>
                          </span>
                          <div className="bar-track">
                            <div
                              className="bar-fill"
                              style={{
                                width: `${pct}%`,
                                background:
                                  span.status === "failed"
                                    ? "#ef4444"
                                    : getStageColor(span.stage),
                              }}
                            />
                          </div>
                          <span className="span-ms">
                            {formatMs(span.latencyMs)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <p className="muted">No recent turns recorded yet.</p>
        )}
      </section>
    </main>
  );
}
