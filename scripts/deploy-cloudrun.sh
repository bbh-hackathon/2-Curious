#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

# Shared GCP project configuration (non-secret; override via env if needed)
GCP_PROJECT_ID="${GCP_PROJECT_ID:-berlinhack26ber-4307}"
GCP_REGION="${GCP_REGION:-europe-west3}"
ARTIFACT_REPO="${ARTIFACT_REPO:-curious-minds}"
CLOUD_RUN_SERVICE="${CLOUD_RUN_SERVICE:-curious-minds}"
ENV_ONLY=0

if [ "${1:-}" = "--env-only" ]; then
  ENV_ONLY=1
fi

if ! command -v gcloud >/dev/null 2>&1; then
  echo "[deploy] Error: gcloud CLI not found in PATH." >&2
  exit 1
fi

ACTIVE_ACCOUNT="$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null || true)"
if [ -z "${ACTIVE_ACCOUNT}" ]; then
  echo "[deploy] Error: No active gcloud account. Run 'gcloud auth login' with an account that has access to project '${GCP_PROJECT_ID}'." >&2
  exit 1
fi

ENV_YAML=""
cleanup() {
  if [ -n "${ENV_YAML}" ] && [ -f "${ENV_YAML}" ]; then
    rm -f "${ENV_YAML}"
  fi
}
trap cleanup EXIT

ENV_ARGS=(--update-env-vars="NODE_ENV=production")
if [ -f "${ROOT_DIR}/.env" ]; then
  ENV_YAML="$(mktemp /tmp/curious-minds-env.XXXXXX)"
  chmod 600 "${ENV_YAML}"

  # Fetch existing Cloud Run env vars (if service exists) so a partial .env never wipes other keys
  EXISTING_ENV_JSON="$(gcloud run services describe "${CLOUD_RUN_SERVICE}" \
    --project="${GCP_PROJECT_ID}" \
    --region="${GCP_REGION}" \
    --format='json(spec.template.spec.containers[0].env)' 2>/dev/null || echo '{}')"

  SYNCED_KEYS="$(EXISTING_ENV_JSON="${EXISTING_ENV_JSON}" node --input-type=module -e '
    import { readFileSync, writeFileSync } from "node:fs";

    const envFile = process.argv[1];
    const outFile = process.argv[2];
    const allowed = new Set([
      "ESPRESSO_API_KEY",
      "GRADIUM_API_KEY",
      "GRADIUM_REGION",
      "GRADIUM_VOICE_ID",
      "GEMINI_API_KEY",
      "GEMINI_MODEL_DEFAULT",
      "GEMINI_MODEL_VISION",
      "GEMINI_MODEL_PLANNER",
      "GEMINI_MODEL_HTML5",
      "GEMINI_MODEL_FOLLOWUP",
      "TAVILY_API_KEY",
      "CLICKHOUSE_URL",
      "CLICKHOUSE_USERNAME",
      "CLICKHOUSE_PASSWORD",
      "CLICKHOUSE_DATABASE",
    ]);

    const entries = new Map();

    // 1. Preserve existing Cloud Run env vars first
    try {
      const parsed = JSON.parse(process.env.EXISTING_ENV_JSON || "{}");
      const existingList = parsed?.spec?.template?.spec?.containers?.[0]?.env ?? [];
      for (const item of existingList) {
        if (item?.name && typeof item.value === "string" && item.name !== "PORT") {
          entries.set(item.name, item.value);
        }
      }
    } catch {
      // Service may not exist yet on first deploy
    }

    entries.set("NODE_ENV", "production");

    // 2. Overlay any non-empty allowed keys from local .env
    const raw = readFileSync(envFile, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!allowed.has(key)) continue;
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith("\"") && val.endsWith("\"")) ||
        (val.startsWith("'\''") && val.endsWith("'\''"))
      ) {
        val = val.slice(1, -1);
      }
      if (val.length > 0) {
        entries.set(key, val);
      }
    }

    const yamlLines = [];
    for (const [k, v] of entries) {
      yamlLines.push(`${k}: ${JSON.stringify(v)}`);
    }
    writeFileSync(outFile, yamlLines.join("\n") + "\n", { mode: 0o600 });
    process.stdout.write([...entries.keys()].join(", "));
  ' "${ROOT_DIR}/.env" "${ENV_YAML}")"

  echo "[deploy] Syncing merged env vars (existing Cloud Run + .env): ${SYNCED_KEYS}"
  ENV_ARGS=(--env-vars-file="${ENV_YAML}")
else
  echo "[deploy] No local .env found; preserving existing Cloud Run env vars."
fi

if [ "${ENV_ONLY}" = "1" ]; then
  if [ -z "${ENV_YAML}" ]; then
    echo "[deploy] Error: --env-only requires a local .env file." >&2
    exit 1
  fi
  echo "[deploy] Updating env vars on Cloud Run service ${CLOUD_RUN_SERVICE} (${GCP_REGION}) as ${ACTIVE_ACCOUNT}..."
  gcloud run services update "${CLOUD_RUN_SERVICE}" \
    --project="${GCP_PROJECT_ID}" \
    --region="${GCP_REGION}" \
    "${ENV_ARGS[@]}"
  exit 0
fi

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo "[deploy] Error: Docker daemon is not running. Start Docker Desktop and retry." >&2
  exit 1
fi

GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || date +%Y%m%d%H%M%S)"
IMAGE="${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/${ARTIFACT_REPO}/${CLOUD_RUN_SERVICE}:${GIT_SHA}"
IMAGE_LATEST="${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/${ARTIFACT_REPO}/${CLOUD_RUN_SERVICE}:latest"

echo "[deploy] Account: ${ACTIVE_ACCOUNT} | Project: ${GCP_PROJECT_ID} | Region: ${GCP_REGION} | Service: ${CLOUD_RUN_SERVICE}"
echo "[deploy] Configuring Docker auth for ${GCP_REGION}-docker.pkg.dev..."
gcloud auth configure-docker "${GCP_REGION}-docker.pkg.dev" --quiet

echo "[deploy] Building linux/amd64 image ${IMAGE}..."
docker build --platform linux/amd64 -t "${IMAGE}" -t "${IMAGE_LATEST}" .

echo "[deploy] Pushing image to Artifact Registry..."
docker push "${IMAGE}"
docker push "${IMAGE_LATEST}"

echo "[deploy] Deploying ${IMAGE} to Cloud Run (${GCP_REGION})..."
gcloud run deploy "${CLOUD_RUN_SERVICE}" \
  --project="${GCP_PROJECT_ID}" \
  --image="${IMAGE}" \
  --region="${GCP_REGION}" \
  --platform=managed \
  --allow-unauthenticated \
  --port=8080 \
  --timeout=3600 \
  --session-affinity \
  --memory=1Gi \
  --cpu=1 \
  --min-instances=0 \
  "${ENV_ARGS[@]}"

SERVICE_URL="$(gcloud run services describe "${CLOUD_RUN_SERVICE}" \
  --project="${GCP_PROJECT_ID}" \
  --region="${GCP_REGION}" \
  --format='value(status.url)')"

echo "[deploy] Live URL: ${SERVICE_URL}"
