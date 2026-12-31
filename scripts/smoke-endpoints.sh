#!/usr/bin/env bash
#
# smoke-endpoints.sh
#
# Smoke checks for OrgX MCP production endpoints.
#
# Usage:
#   ./scripts/smoke-endpoints.sh
#   ./scripts/smoke-endpoints.sh https://mcp.useorgx.com https://useorgx.com

set -euo pipefail

MCP_BASE="${1:-https://mcp.useorgx.com}"
APEX_BASE="${2:-https://useorgx.com}"

PASS_COUNT=0
FAIL_COUNT=0

check_endpoint() {
  local name="$1"
  local url="$2"
  local expected_status="$3"
  local expected_pattern="${4:-}"

  local tmp
  tmp="$(mktemp)"

  local status
  # One slow database or Redis probe answers 503 for a moment. A real outage outlasts two retries.
  status="$(curl -sS --retry 2 --retry-delay 5 -o "$tmp" -w '%{http_code}' "$url")"

  if [[ "$status" != "$expected_status" ]]; then
    echo "FAIL: $name"
    echo "   URL: $url"
    echo "   Expected HTTP $expected_status, got $status"
    FAIL_COUNT=$((FAIL_COUNT + 1))
    rm -f "$tmp"
    return
  fi

  if [[ -n "$expected_pattern" ]] && ! grep -q "$expected_pattern" "$tmp"; then
    echo "FAIL: $name"
    echo "   URL: $url"
    echo "   Expected body to include pattern: $expected_pattern"
    echo "   Body preview:"
    head -c 200 "$tmp" || true
    echo
    FAIL_COUNT=$((FAIL_COUNT + 1))
    rm -f "$tmp"
    return
  fi

  echo "PASS: $name ($status)"
  PASS_COUNT=$((PASS_COUNT + 1))
  rm -f "$tmp"
}

check_redirected_endpoint() {
  local name="$1"
  local url="$2"
  local expected_status="$3"
  local expected_pattern="$4"
  local expected_location_prefix="$5"

  local headers_tmp
  local body_tmp
  headers_tmp="$(mktemp)"
  body_tmp="$(mktemp)"

  local final_status
  final_status="$(curl -sS -L -D "$headers_tmp" -o "$body_tmp" -w '%{http_code}' "$url")"

  if [[ "$final_status" != "$expected_status" ]]; then
    echo "FAIL: $name"
    echo "   URL: $url"
    echo "   Expected final HTTP $expected_status, got $final_status"
    FAIL_COUNT=$((FAIL_COUNT + 1))
    rm -f "$headers_tmp" "$body_tmp"
    return
  fi

  if ! grep -q "$expected_pattern" "$body_tmp"; then
    echo "FAIL: $name"
    echo "   URL: $url"
    echo "   Expected body to include pattern: $expected_pattern"
    echo "   Body preview:"
    head -c 200 "$body_tmp" || true
    echo
    FAIL_COUNT=$((FAIL_COUNT + 1))
    rm -f "$headers_tmp" "$body_tmp"
    return
  fi

  local first_location
  first_location="$(awk 'BEGIN{IGNORECASE=1} /^location:/ {print $2; exit}' "$headers_tmp" | tr -d '\r')"
  if [[ -n "$expected_location_prefix" && -n "$first_location" && "$first_location" != "$expected_location_prefix"* ]]; then
    echo "FAIL: $name"
    echo "   URL: $url"
    echo "   Expected redirect location to start with: $expected_location_prefix"
    echo "   Got: $first_location"
    FAIL_COUNT=$((FAIL_COUNT + 1))
    rm -f "$headers_tmp" "$body_tmp"
    return
  fi

  if [[ -n "$first_location" ]]; then
    echo "PASS: $name ($final_status via redirect)"
  else
    echo "PASS: $name ($final_status)"
  fi
  PASS_COUNT=$((PASS_COUNT + 1))
  rm -f "$headers_tmp" "$body_tmp"
}

check_registry_auth() {
  local name="$1"
  local url="$2"
  local tmp
  tmp="$(mktemp)"
  local status
  status="$(curl -sS -o "$tmp" -w '%{http_code}' "$url")"
  local record
  record="$(tr -d '\r\n' < "$tmp")"
  local prefix='v=MCPv1; k=ed25519; p='
  local encoded="${record#"$prefix"}"
  local byte_count=0
  if [[ "$status" == "200" && "$record" == "$prefix"* ]]; then
    byte_count="$(printf '%s' "$encoded" | openssl base64 -d -A 2>/dev/null | wc -c | tr -d ' ')"
  fi
  if [[ "$status" != "200" || ! "$encoded" =~ ^[A-Za-z0-9+/]{43}=$ || "$byte_count" != "32" ]]; then
    echo "FAIL: $name"
    echo "   URL: $url"
    echo "   Expected HTTP 200 with one raw 32-byte Ed25519 key"
    FAIL_COUNT=$((FAIL_COUNT + 1))
  else
    echo "PASS: $name ($status, 32-byte Ed25519 key)"
    PASS_COUNT=$((PASS_COUNT + 1))
  fi
  rm -f "$tmp"
}

echo "Running OrgX MCP endpoint smoke checks..."
echo "   MCP base:  $MCP_BASE"
echo "   Apex base: $APEX_BASE"
echo

# ── Core health ──────────────────────────────────────────────────────────────
check_endpoint "Health check" "$MCP_BASE/healthz" "200" "ok"

# ── Upstream connectivity (catches redirect / DNS / cert issues) ─────────────
# The MCP worker proxies API calls to ORGX_API_URL. If that URL redirects,
# every tool call silently fails. This check catches it within minutes of deploy.
check_endpoint "Upstream: OrgX API health (via MCP /healthz?check=upstream)" \
  "$MCP_BASE/healthz?check=upstream" "200" "upstream"
check_endpoint "OAuth authorization server discovery" "$MCP_BASE/.well-known/oauth-authorization-server" "200" "authorization_endpoint"
check_endpoint "OAuth protected resource metadata" "$MCP_BASE/.well-known/oauth-protected-resource" "200" "authorization_servers"
check_registry_auth "Registry auth on MCP subdomain" "$MCP_BASE/.well-known/mcp-registry-auth"
check_redirected_endpoint \
  "Registry auth on apex" \
  "$APEX_BASE/.well-known/mcp-registry-auth" \
  "200" \
  "v=MCPv1; k=ed25519; p=" \
  "https://useorgx.com/.well-known/mcp-registry-auth"

echo
if [[ "$FAIL_COUNT" -gt 0 ]]; then
  echo "Smoke checks failed ($FAIL_COUNT failed, $PASS_COUNT passed)."
  exit 1
fi

echo "All endpoint smoke checks passed ($PASS_COUNT checks)."
