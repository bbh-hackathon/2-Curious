#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

GCP_PROJECT_ID="${GCP_PROJECT_ID:-berlinhack26ber-4307}"
GCP_REGION="${GCP_REGION:-europe-west3}"
ARTIFACT_REPO="${ARTIFACT_REPO:-curious-minds}"
CLOUD_RUN_SERVICE="${CLOUD_RUN_SERVICE:-curious-minds}"

if ! command -v gcloud >/dev/null 2>&1; then
  echo "[deploy] Error: gcloud CLI not found in PATH." >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
  echo "[deploy] Error: Docker daemon is not running. Start Docker Desktop and retry." >&2
  exit 1
fi

GIT_SHA="$(git rev-parse --short HEAD 2>/dev/null || date +%Y%m%d%H%M%S)"
IMAGE="${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/${ARTIFACT_REPO}/${CLOUD_RUN_SERVICE}:${GIT_SHA}"
IMAGE_LATEST="${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/${ARTIFACT_REPO}/${CLOUD_RUN_SERVICE}:latest"

echo "[deploy] Project: ${GCP_PROJECT_ID} | Region: ${GCP_REGION} | Service: ${CLOUD_RUN_SERVICE}"
echo "[deploy] Configuring Docker auth for ${GCP_REGION}-docker.pkg.dev..."
gcloud auth configure-docker "${GCP_REGION}-docker.pkg.dev" --quiet

echo "[deploy] Building linux/amd64 image ${IMAGE}..."
docker build --platform linux/amd64 -t "${IMAGE}" -t "${IMAGE_LATEST}" .

echo "[deploy] Pushing image to Artifact Registry..."
docker push "${IMAGE}"
docker push "${IMAGE_LATEST}"

ENV_PAIRS=("NODE_ENV=production")
if [ -f "${ROOT_DIR}/.env" ]; then
  ALLOWED_KEYS=(
    ESPRESSO_API_KEY
    GRADIUM_API_KEY
    GRADIUM_REGION
    GRADIUM_VOICE_ID
    GEMINI_API_KEY
    GEMINI_MODEL_DEFAULT
    GEMINI_MODEL_VISION
    GEMINI_MODEL_PLANNER
    GEMINI_MODEL_HTML5
    GEMINI_MODEL_FOLLOWUP
    TAVILY_API_KEY
    CLICKHOUSE_URL
    CLICKHOUSE_USERNAME
    CLICKHOUSE_PASSWORD
    CLICKHOUSE_DATABASE
  )
  while IFS='=' read -r raw_key raw_val || [ -n "${raw_key:-}" ]; do
    key="$(printf '%s' "${raw_key}" | tr -d '[:space:]')"
    [[ -z "$key" || "$key" == \#* ]] && continue
    val="${raw_val%$'\r'}"
    val="${val#\"}"
    val="${val%\"}"
    val="${val#\'}"
    val="${val%\'}"
    [ -z "$val" ] && continue
    for allowed in "${ALLOWED_KEYS[@]}"; do
      if [ "$key" = "$allowed" ]; then
        ENV_PAIRS+=("${key}=${val}")
        break
      fi
    done
  done < "${ROOT_DIR}/.env"
fi

ENV_STRING="$(IFS=,; echo "${ENV_PAIRS[*]}")"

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
  --update-env-vars="${ENV_STRING}"

SERVICE_URL="$(gcloud run services describe "${CLOUD_RUN_SERVICE}" \
  --project="${GCP_PROJECT_ID}" \
  --region="${GCP_REGION}" \
  --format='value(status.url)')"

echo "[deploy] Live URL: ${SERVICE_URL}"
