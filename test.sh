#!/bin/sh
# Run every test in a separate, throwaway copy of the app. Your own data is not touched.
cd "$(dirname "$0")"
export DEMO_TODAY=2026-12-20 APP_PORT=0 GEMINI_API_KEY= GROQ_API_KEY= OLLAMA_BASE_URL= SARVAM_API_KEY=
dc="docker compose -p staffdesk-test --env-file .env.example --profile tests"
$dc build setup && $dc run --rm tests "$@"
code=$?
[ $code -ne 0 ] && $dc logs --tail 40 app mcp setup
$dc down --volumes --remove-orphans >/dev/null 2>&1
exit $code
