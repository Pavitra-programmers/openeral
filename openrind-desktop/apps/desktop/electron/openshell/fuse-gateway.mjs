// App-owned lifecycle for the README's paired, local FUSE control plane.
//
// The primary runtime requires the vendored CLI, gateway, and supervisor to
// agree on the default-off --fuse contract. The stock OpenShell service remains
// independent: this module installs a separately named local systemd service
// that uses only the desktop's bundled patched binaries.

import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { buildFuseWslEnv, shellQuote } from "./fuse-runtime.mjs";
import { DISTRO_NAME, ensureDistroRunning, toWslPath, wslRun } from "./wsl.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const MANAGED_FUSE_GATEWAY_ENDPOINT = "https://127.0.0.1:18770";

const RUNTIME_NAMES = ["openshell", "openshell-gateway", "openshell-sandbox"];
const RUNTIME_DIR = "/opt/openrind-desktop/fuse-runtime";
const STATE_DIR = "/var/lib/openrind-desktop/fuse-gateway";
const CLIENT_DIR = "/home/banker/.config/openrind-desktop/fuse-gateway";
const CLI_CONFIG_DIR = "/home/banker/.config/openshell";
const CLI_GATEWAYS_DIR = `${CLI_CONFIG_DIR}/gateways`;
const CLI_GATEWAY_DIR = `${CLI_GATEWAYS_DIR}/openshell`;
const CLI_MTLS_DIR = `${CLI_GATEWAY_DIR}/mtls`;
const SERVICE_USER = "openrind-gw";
const CONFIG_VERSION = "mtls-unprivileged-v7-cli-ownership";
const SERVICE_NAME = "openrind-desktop-fuse-gateway.service";
const SERVICE_PATH = `/etc/systemd/system/${SERVICE_NAME}`;

function runtimeDigestCommand() {
  const binaries = RUNTIME_NAMES.map((name) => shellQuote(`${RUNTIME_DIR}/${name}`)).join(" ");
  return `sha256sum ${binaries} | sha256sum | awk '{print $1}'`;
}

function hasRuntime(dir) {
  return RUNTIME_NAMES.every((name) => existsSync(join(dir, name)));
}

function runtimeCandidates(env = process.env) {
  const candidates = [];
  const override = env.OPENRIND_DESKTOP_FUSE_RUNTIME_DIR?.trim();
  if (override) candidates.push(override);
  if (process.resourcesPath) {
    candidates.push(join(process.resourcesPath, "openshell", "fuse-runtime"));
  }
  // Development source tree: electron/openshell -> desktop -> apps ->
  // openrind-desktop -> repository root.
  candidates.push(resolve(__dirname, "../../../../../vendor/openshell/target/debug"));
  candidates.push(resolve(__dirname, "../../../../../vendor/openshell/target/release"));
  return [...new Set(candidates)];
}

export function resolveManagedFuseRuntime(env = process.env) {
  const dir = runtimeCandidates(env).find(hasRuntime);
  if (!dir) {
    throw new Error(
      "The bundled OpenShell FUSE runtime is missing. Reinstall Openrind Desktop, or in development build the vendored openshell, openshell-gateway, and openshell-sandbox binaries.",
    );
  }
  return {
    dir,
    cli: join(dir, "openshell"),
    gateway: join(dir, "openshell-gateway"),
    supervisor: join(dir, "openshell-sandbox"),
  };
}

function runtimeId(runtime) {
  if (runtime.sourceId) return runtime.sourceId;
  return RUNTIME_NAMES.map((name) => {
    const stat = statSync(join(runtime.dir, name));
    return `${name}:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
  }).join("|");
}

function findHostFuseRuntimeArchive() {
  const candidates = [];
  if (process.resourcesPath) {
    candidates.push(join(process.resourcesPath, "openshell", "fuse-runtime.tar.gz"));
  }
  candidates.push(resolve(__dirname, "../../resources/openshell/fuse-runtime.tar.gz"));
  return candidates.find((p) => existsSync(p)) ?? null;
}

function findHostFuseRuntimeDir() {
  const candidates = [];
  const override = process.env.OPENRIND_DESKTOP_FUSE_RUNTIME_DIR?.trim();
  if (override) candidates.push(override);
  if (process.resourcesPath) {
    candidates.push(join(process.resourcesPath, "openshell", "fuse-runtime"));
  }
  candidates.push(resolve(__dirname, "../../resources/openshell/fuse-runtime"));
  candidates.push(resolve(__dirname, "../../../../../vendor/openshell/target/debug"));
  candidates.push(resolve(__dirname, "../../../../../vendor/openshell/target/release"));
  return (
    candidates.find((dir) => existsSync(dir) && RUNTIME_NAMES.every((name) => existsSync(join(dir, name)))) ?? null
  );
}

// Packaged Windows builds carry the patched binaries inside the imported rootfs or bundled archive.
async function resolveDistroRuntime(run = wslRun) {
  const hostArchive = findHostFuseRuntimeArchive();
  const hostDir = findHostFuseRuntimeDir();

  if (hostArchive) {
    const wslArchive = toWslPath(hostArchive);
    await run(
      [
        "-d",
        DISTRO_NAME,
        "--user",
        "root",
        "--",
        "sh",
        "-c",
        `if [ ! -x ${shellQuote(`${RUNTIME_DIR}/openshell-gateway`)} ] || [ ! -f ${shellQuote(`${RUNTIME_DIR}/source-id`)} ] || (${shellQuote(`${RUNTIME_DIR}/openshell-gateway`)} --version 2>&1 | grep -q '0\\.0\\.45'); then ` +
          `mkdir -p /opt/openrind-desktop && ` +
          `tar -xzf ${shellQuote(wslArchive)} -C /opt/openrind-desktop/ 2>/dev/null && ` +
          `chmod 0755 ${shellQuote(RUNTIME_DIR)}/* 2>/dev/null || true; ` +
          `${runtimeDigestCommand()} > ${shellQuote(`${RUNTIME_DIR}/source-id`)} && ` +
          `ln -sf ${shellQuote(`${RUNTIME_DIR}/openshell`)} /usr/local/bin/openshell 2>/dev/null || true; ` +
        `fi`,
      ],
      { timeout: 30_000 },
    ).catch(() => {});
  } else if (hostDir) {
    const wslDir = toWslPath(hostDir);
    await run(
      [
        "-d",
        DISTRO_NAME,
        "--user",
        "root",
        "--",
        "sh",
        "-c",
        `if [ ! -x ${shellQuote(`${RUNTIME_DIR}/openshell-gateway`)} ] || [ ! -f ${shellQuote(`${RUNTIME_DIR}/source-id`)} ] || (${shellQuote(`${RUNTIME_DIR}/openshell-gateway`)} --version 2>&1 | grep -q '0\\.0\\.45'); then ` +
          `mkdir -p ${shellQuote(RUNTIME_DIR)} && ` +
          `cp -p ${shellQuote(wslDir)}/* ${shellQuote(RUNTIME_DIR)}/ 2>/dev/null && ` +
          `chmod 0755 ${shellQuote(RUNTIME_DIR)}/* 2>/dev/null || true; ` +
          `${runtimeDigestCommand()} > ${shellQuote(`${RUNTIME_DIR}/source-id`)} && ` +
          `ln -sf ${shellQuote(`${RUNTIME_DIR}/openshell`)} /usr/local/bin/openshell 2>/dev/null || true; ` +
        `fi`,
      ],
      { timeout: 30_000 },
    ).catch(() => {});
  }

  const result = await run(
    ["-d", DISTRO_NAME, "--", "sh", "-c", RUNTIME_NAMES.map((name) =>
      `test -x ${shellQuote(`${RUNTIME_DIR}/${name}`)}`).join(" && ") +
      ` && ${runtimeDigestCommand()}`],
    { timeout: 15_000 },
  );
  if (result.exitCode !== 0) throw new Error("The bundled OpenShell FUSE runtime is missing from the managed distro. Reinstall Openrind Desktop.");
  return { dir: RUNTIME_DIR, cli: `${RUNTIME_DIR}/openshell`, gateway: `${RUNTIME_DIR}/openshell-gateway`, supervisor: `${RUNTIME_DIR}/openshell-sandbox`, sourceId: result.stdout.trim() };
}

function resolvedEndpoint() {
  // OPENSHELL_GATEWAY_ENDPOINT is deliberately not consulted here. That
  // variable is written below for every FUSE invocation; accepting a stale
  // inherited value could silently route the primary runtime to stock
  // OpenShell, which does not implement --fuse. The app-owned service also
  // binds this exact endpoint, so accepting a second override would make the
  // CLI and service disagree.
  return MANAGED_FUSE_GATEWAY_ENDPOINT;
}

function activateRuntime(runtime, endpoint) {
  process.env.OPENSHELL_BIN = "/opt/openrind-desktop/fuse-runtime/openshell";
  process.env.OPENSHELL_GATEWAY_ENDPOINT = endpoint;
  process.env.OPENSHELL_TLS_CA = `${CLIENT_DIR}/ca.crt`;
  process.env.OPENSHELL_TLS_CERT = `${CLIENT_DIR}/tls.crt`;
  process.env.OPENSHELL_TLS_KEY = `${CLIENT_DIR}/tls.key`;
}

function gatewayToml(runtime) {
  return `[openshell]
version = 1

[openshell.gateway]
bind_address = "127.0.0.1:18770"
log_level = "info"
compute_drivers = ["docker"]
disable_tls = false

[openshell.gateway.auth]
allow_unauthenticated_users = false

[openshell.gateway.gateway_jwt]
signing_key_path = "${STATE_DIR}/jwt/signing.pem"
public_key_path = "${STATE_DIR}/jwt/public.pem"
kid_path = "${STATE_DIR}/jwt/kid"
gateway_id = "openrind-desktop-fuse"
ttl_secs = 0

[openshell.drivers.docker]
default_image = "openrind-shell-fuse:local"
image_pull_policy = "Never"
sandbox_namespace = "openrind-desktop-fuse"
grpc_endpoint = "https://host.openshell.internal:18770"
guest_tls_ca = "${STATE_DIR}/tls/ca.crt"
guest_tls_cert = "${STATE_DIR}/tls/client/tls.crt"
guest_tls_key = "${STATE_DIR}/tls/client/tls.key"
supervisor_bin = "/opt/openrind-desktop/fuse-runtime/openshell-sandbox"
enable_fuse = true
`;
}

function systemdUnit() {
  return `[Unit]
Description=Openrind Desktop paired OpenShell FUSE gateway
After=network.target

[Service]
Type=simple
User=openrind-gw
Group=openrind-gw
SupplementaryGroups=docker
Environment=HOME=/var/lib/openrind-desktop/fuse-gateway/home
Environment=OPENSHELL_TLS_CERT=/var/lib/openrind-desktop/fuse-gateway/tls/server/tls.crt
Environment=OPENSHELL_TLS_KEY=/var/lib/openrind-desktop/fuse-gateway/tls/server/tls.key
Environment=OPENSHELL_TLS_CLIENT_CA=/var/lib/openrind-desktop/fuse-gateway/tls/ca.crt
Environment=OPENSHELL_ENABLE_MTLS_AUTH=true
NoNewPrivileges=true
ExecStart=${RUNTIME_DIR}/openshell-gateway --config ${STATE_DIR}/gateway.toml --db-url sqlite:${STATE_DIR}/gateway.db?mode=rwc
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
`;
}

async function gatewayInfo(runtime, endpoint) {
  const command = [
    shellQuote(toWslPath(runtime.cli)),
    "--gateway-endpoint",
    shellQuote(endpoint),
    "status",
  ].join(" ");
  const result = await wslRun(
    ["-d", DISTRO_NAME, "--", "bash", "-lc", `timeout 8 ${command}`],
    { env: buildFuseWslEnv(), timeout: 12_000 },
  ).catch((error) => ({
    exitCode: -1,
    stdout: "",
    stderr: error instanceof Error ? error.message : String(error),
  }));

  const clean = `${result.stdout}\n${result.stderr}`.replace(
    /\x1b\[[0-9;]*[a-zA-Z]/g,
    "",
  );
  if (
    result.exitCode === 0 &&
    (/Status:\s*(?:Connected|Ready|ok)/i.test(clean) ||
      /Connected|Ready/i.test(clean))
  ) {
    return { exitCode: 0, stdout: result.stdout, stderr: result.stderr };
  }
  return {
    exitCode: -1,
    stdout: result.stdout,
    stderr: result.stderr || clean.trim() || "Gateway on 18770 is not connected",
  };
}

export async function registerManagedFuseGatewayRegistration() {
  const common = ["-d", DISTRO_NAME, "--user", "banker", "--", `${RUNTIME_DIR}/openshell`];
  const options = { env: buildFuseWslEnv(), timeout: 15_000 };
  await wslRun([...common, "gateway", "remove", "openshell"], options).catch(() => {});
  const added = await wslRun(
    [...common, "gateway", "add", MANAGED_FUSE_GATEWAY_ENDPOINT, "--local", "--name", "openshell"],
    options,
  );
  if (added.exitCode !== 0) {
    throw new Error(`Could not register the managed OpenShell gateway: ${(added.stderr || added.stdout).trim()}`);
  }
  const selected = await wslRun([...common, "gateway", "select", "openshell"], options);
  if (selected.exitCode !== 0) {
    throw new Error(`Could not select the managed OpenShell gateway: ${(selected.stderr || selected.stdout).trim()}`);
  }
}

async function provisionManagedGateway(runtime, { restart = false } = {}) {
  const sourceId = runtimeId(runtime);
  const source = Object.fromEntries(
    RUNTIME_NAMES.map((name) => [name, toWslPath(join(runtime.dir, name))]),
  );
  const configPath = `${STATE_DIR}/gateway.toml`;
  const script = [
    "set -euo pipefail",
    "umask 077",
    "if ! dpkg -s libz3-4 >/dev/null 2>&1; then",
    "  (apt-get update && apt-get install -y libz3-4) || true",
    "fi",
    `getent group docker >/dev/null || groupadd docker`,
    `id ${SERVICE_USER} >/dev/null 2>&1 || useradd --system --home ${shellQuote(`${STATE_DIR}/home`)} --shell /usr/sbin/nologin ${SERVICE_USER}`,
    `usermod -a -G docker ${SERVICE_USER}`,
    `usermod -a -G docker banker`,
    `install -d -m 0755 -o root -g root ${shellQuote(RUNTIME_DIR)}`,
    `install -d -m 0700 -o ${SERVICE_USER} -g ${SERVICE_USER} ${shellQuote(STATE_DIR)} ${shellQuote(`${STATE_DIR}/home`)} ${shellQuote(`${STATE_DIR}/jwt`)} ${shellQuote(`${STATE_DIR}/tls`)} ${shellQuote(`${STATE_DIR}/tls/server`)} ${shellQuote(`${STATE_DIR}/tls/client`)}`,
    `install -d -m 0700 -o banker -g banker ${shellQuote(CLIENT_DIR)}`,
    `install -d -m 0700 -o banker -g banker ${shellQuote(CLI_CONFIG_DIR)} ${shellQuote(CLI_GATEWAYS_DIR)} ${shellQuote(CLI_GATEWAY_DIR)} ${shellQuote(CLI_MTLS_DIR)}`,
    "changed=0",
    `restart_requested=${restart ? 1 : 0}`,
    `if [ ! -f ${shellQuote(`${RUNTIME_DIR}/source-id`)} ] || ! grep -Fqx ${shellQuote(sourceId)} ${shellQuote(`${RUNTIME_DIR}/source-id`)}; then`,
    `  if [ -f ${shellQuote(source.openshell)} ] && [ ${shellQuote(source.openshell)} != ${shellQuote(`${RUNTIME_DIR}/openshell`)} ]; then`,
    `    install -m 0755 -o root -g root ${shellQuote(source.openshell)} ${shellQuote(`${RUNTIME_DIR}/openshell`)}`,
    `    install -m 0755 -o root -g root ${shellQuote(source["openshell-gateway"])} ${shellQuote(`${RUNTIME_DIR}/openshell-gateway`)}`,
    `    install -m 0755 -o root -g root ${shellQuote(source["openshell-sandbox"])} ${shellQuote(`${RUNTIME_DIR}/openshell-sandbox`)}`,
    `  fi`,
    `  printf '%s' ${shellQuote(sourceId)} > ${shellQuote(`${RUNTIME_DIR}/source-id`)}`,
    `  changed=1`,
    `fi`,
    `if [ ! -s ${shellQuote(`${STATE_DIR}/tls/ca.crt`)} ]; then`,
    `  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj /CN=openrind-desktop-fuse-ca -keyout ${shellQuote(`${STATE_DIR}/tls/ca.key`)} -out ${shellQuote(`${STATE_DIR}/tls/ca.crt`)} >/dev/null 2>&1`,
    "fi",
    `if [ ! -s ${shellQuote(`${STATE_DIR}/tls/server/tls.crt`)} ] || ! openssl x509 -in ${shellQuote(`${STATE_DIR}/tls/server/tls.crt`)} -noout -text 2>/dev/null | grep -q 'IP Address:172.19.0.1'; then`,
    `  openssl req -newkey rsa:2048 -nodes -subj /CN=localhost -keyout ${shellQuote(`${STATE_DIR}/tls/server/tls.key`)} -out ${shellQuote(`${STATE_DIR}/tls/server/server.csr`)} >/dev/null 2>&1`,
    `  printf '%s\\n' 'subjectAltName=DNS:localhost,DNS:host.openshell.internal,IP:127.0.0.1,IP:0:0:0:0:0:0:0:1,IP:172.19.0.1' 'extendedKeyUsage=serverAuth' > ${shellQuote(`${STATE_DIR}/tls/server/extensions`)}`,
    `  openssl x509 -req -days 3650 -in ${shellQuote(`${STATE_DIR}/tls/server/server.csr`)} -CA ${shellQuote(`${STATE_DIR}/tls/ca.crt`)} -CAkey ${shellQuote(`${STATE_DIR}/tls/ca.key`)} -CAcreateserial -extfile ${shellQuote(`${STATE_DIR}/tls/server/extensions`)} -out ${shellQuote(`${STATE_DIR}/tls/server/tls.crt`)} >/dev/null 2>&1`,
    "fi",
    `if [ ! -s ${shellQuote(`${STATE_DIR}/tls/client/tls.crt`)} ]; then`,
    `  openssl req -newkey rsa:2048 -nodes -subj /CN=openrind-desktop-sandbox -keyout ${shellQuote(`${STATE_DIR}/tls/client/tls.key`)} -out ${shellQuote(`${STATE_DIR}/tls/client/client.csr`)} >/dev/null 2>&1`,
    `  printf '%s\\n' 'extendedKeyUsage=clientAuth' > ${shellQuote(`${STATE_DIR}/tls/client/extensions`)}`,
    `  openssl x509 -req -days 3650 -in ${shellQuote(`${STATE_DIR}/tls/client/client.csr`)} -CA ${shellQuote(`${STATE_DIR}/tls/ca.crt`)} -CAkey ${shellQuote(`${STATE_DIR}/tls/ca.key`)} -CAcreateserial -extfile ${shellQuote(`${STATE_DIR}/tls/client/extensions`)} -out ${shellQuote(`${STATE_DIR}/tls/client/tls.crt`)} >/dev/null 2>&1`,
    "fi",
    `if [ ! -s ${shellQuote(`${CLIENT_DIR}/tls.crt`)} ]; then`,
    `  openssl req -newkey rsa:2048 -nodes -subj /CN=openrind-desktop-user -keyout ${shellQuote(`${CLIENT_DIR}/tls.key`)} -out ${shellQuote(`${CLIENT_DIR}/client.csr`)} >/dev/null 2>&1`,
    `  printf '%s\\n' 'extendedKeyUsage=clientAuth' > ${shellQuote(`${CLIENT_DIR}/extensions`)}`,
    `  openssl x509 -req -days 3650 -in ${shellQuote(`${CLIENT_DIR}/client.csr`)} -CA ${shellQuote(`${STATE_DIR}/tls/ca.crt`)} -CAkey ${shellQuote(`${STATE_DIR}/tls/ca.key`)} -CAcreateserial -extfile ${shellQuote(`${CLIENT_DIR}/extensions`)} -out ${shellQuote(`${CLIENT_DIR}/tls.crt`)} >/dev/null 2>&1`,
    "fi",
    `cp ${shellQuote(`${STATE_DIR}/tls/ca.crt`)} ${shellQuote(`${CLIENT_DIR}/ca.crt`)}`,
    `ln -sf ${shellQuote(`${CLIENT_DIR}/ca.crt`)} ${shellQuote(`${CLI_MTLS_DIR}/ca.crt`)}`,
    `ln -sf ${shellQuote(`${CLIENT_DIR}/tls.crt`)} ${shellQuote(`${CLI_MTLS_DIR}/tls.crt`)}`,
    `ln -sf ${shellQuote(`${CLIENT_DIR}/tls.key`)} ${shellQuote(`${CLI_MTLS_DIR}/tls.key`)}`,
    `chown -R banker:banker ${shellQuote(CLIENT_DIR)}`,
    `chown -h banker:banker ${shellQuote(`${CLI_MTLS_DIR}/ca.crt`)} ${shellQuote(`${CLI_MTLS_DIR}/tls.crt`)} ${shellQuote(`${CLI_MTLS_DIR}/tls.key`)}`,
    `chmod 700 ${shellQuote(CLIENT_DIR)}`,
    `chmod 600 ${shellQuote(`${CLIENT_DIR}/tls.key`)}`,
    `if [ ! -s ${shellQuote(`${STATE_DIR}/jwt/signing.pem`)} ]; then`,
    `  openssl genpkey -algorithm ED25519 -out ${shellQuote(`${STATE_DIR}/jwt/signing.pem`)}`,
    `  openssl pkey -in ${shellQuote(`${STATE_DIR}/jwt/signing.pem`)} -pubout -out ${shellQuote(`${STATE_DIR}/jwt/public.pem`)}`,
    `  printf '%s\\n' 'openrind-desktop-fuse' > ${shellQuote(`${STATE_DIR}/jwt/kid`)}`,
    "fi",
    `if ! cmp -s <(printf '%s' ${shellQuote(gatewayToml(runtime))}) ${shellQuote(configPath)} 2>/dev/null; then`,
    `  printf '%s' ${shellQuote(gatewayToml(runtime))} > ${shellQuote(configPath)}`,
    `  changed=1`,
    `fi`,
    `if ! grep -Fqx ${shellQuote(CONFIG_VERSION)} ${shellQuote(`${STATE_DIR}/config-version`)} 2>/dev/null; then`,
    `  printf '%s' ${shellQuote(CONFIG_VERSION)} > ${shellQuote(`${STATE_DIR}/config-version`)}`,
    `  changed=1`,
    `fi`,
    `if ! cmp -s <(printf '%s' ${shellQuote(systemdUnit())}) ${shellQuote(SERVICE_PATH)} 2>/dev/null; then`,
    `  printf '%s' ${shellQuote(systemdUnit())} > ${shellQuote(SERVICE_PATH)}`,
    `  changed=1`,
    `fi`,
    `chown -R ${SERVICE_USER}:${SERVICE_USER} ${shellQuote(STATE_DIR)}`,
    `chmod 700 ${shellQuote(STATE_DIR)}`,
    `chmod 600 ${shellQuote(configPath)} ${shellQuote(`${STATE_DIR}/jwt/signing.pem`)} ${shellQuote(`${STATE_DIR}/tls/ca.key`)} ${shellQuote(`${STATE_DIR}/tls/server/tls.key`)} ${shellQuote(`${STATE_DIR}/tls/client/tls.key`)}`,
    `touch ${shellQuote(`${STATE_DIR}/gateway.log`)}`,
    `chown ${SERVICE_USER}:${SERVICE_USER} ${shellQuote(`${STATE_DIR}/gateway.log`)}`,
    `chmod 600 ${shellQuote(`${STATE_DIR}/gateway.log`)}`,
    "service docker start 2>/dev/null || systemctl start docker 2>/dev/null || true",
    "chown root:docker /var/run/docker.sock 2>/dev/null || true",
    "chmod 660 /var/run/docker.sock 2>/dev/null || true",
    "systemctl daemon-reload 2>/dev/null || true",
    `systemctl enable ${shellQuote(SERVICE_NAME)} 2>/dev/null || true`,
    `if [ "$changed" -eq 1 ] || [ "$restart_requested" -eq 1 ] || ! systemctl is-active --quiet ${shellQuote(SERVICE_NAME)}; then`,
    `  systemctl stop ${shellQuote(SERVICE_NAME)} 2>/dev/null || true`,
    `  pkill -f '^${RUNTIME_DIR}/openshell-gateway --config ${STATE_DIR}/gateway.toml' 2>/dev/null || true`,
    `  for attempt in {1..50}; do`,
    `    pgrep -f '^${RUNTIME_DIR}/openshell-gateway --config ${STATE_DIR}/gateway.toml' >/dev/null || break`,
    "    sleep 0.1",
    "  done",
    `  if pgrep -f '^${RUNTIME_DIR}/openshell-gateway --config ${STATE_DIR}/gateway.toml' >/dev/null; then`,
    "    echo 'The previous managed OpenShell gateway did not stop.' >&2",
    "    exit 1",
    "  fi",
    `  systemctl start ${shellQuote(SERVICE_NAME)}`,
    "fi",
    `if [ -f ${shellQuote(`${CLIENT_DIR}/haloop-anthropic.yaml`)} ]; then`,
    `  OPENSHELL_TLS_CA=${CLIENT_DIR}/ca.crt OPENSHELL_TLS_CERT=${CLIENT_DIR}/tls.crt OPENSHELL_TLS_KEY=${CLIENT_DIR}/tls.key ${RUNTIME_DIR}/openshell --gateway-endpoint https://127.0.0.1:18770 provider profile import --file ${shellQuote(`${CLIENT_DIR}/haloop-anthropic.yaml`)} 2>/dev/null || true`,
    `fi`,
    "sleep 1",
  ].join("\n");

  const result = await wslRun(
    ["-d", DISTRO_NAME, "--user", "root", "--", "bash", "-lc", script],
    { timeout: 60_000 },
  );
  if (result.exitCode === 0) return;

  const detail = (result.stderr || result.stdout || "no output").trim();
  throw new Error(`Could not start the managed OpenShell FUSE gateway: ${detail}`);
}

async function waitForGateway(runtime, endpoint) {
  let lastDetail = "gateway did not respond";
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const result = await gatewayInfo(runtime, endpoint);
    if (result.exitCode === 0) return;
    lastDetail = (result.stderr || result.stdout || `exit ${result.exitCode}`).trim();
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }
  const journal = await wslRun(
    ["-d", DISTRO_NAME, "--user", "root", "--", "sh", "-c", `tail -n 30 ${STATE_DIR}/gateway.log 2>/dev/null || journalctl -u ${SERVICE_NAME} -n 20 --no-pager 2>/dev/null || true`],
    { timeout: 10_000 },
  ).catch(() => ({ stdout: "" }));
  const logTail = journal.stdout ? `\nGateway logs:\n${journal.stdout.trim()}` : "";
  throw new Error(
    `The managed OpenShell FUSE gateway at ${endpoint} did not become healthy: ${lastDetail}${logTail}`,
  );
}

async function resolveRuntime() {
  try {
    return resolveManagedFuseRuntime();
  } catch (error) {
    if (process.env.OPENRIND_DESKTOP_FUSE_RUNTIME_DIR) throw error;
    return resolveDistroRuntime();
  }
}

function createGatewayEnsurer({
  ensureDistro = ensureDistroRunning,
  resolve = resolveRuntime,
  probe = gatewayInfo,
  provision = provisionManagedGateway,
  wait = waitForGateway,
  register = registerManagedFuseGatewayRegistration,
} = {}) {
  let startupPromise = null;
  return async function ensure({ onProgress, force = false, reuseHealthy = true } = {}) {
    if (force) startupPromise = null;
    if (!startupPromise) {
      startupPromise = (async () => {
        await ensureDistro();
        const runtime = await resolve();
        const endpoint = resolvedEndpoint();
        activateRuntime(runtime, endpoint);

        let upToDate = false;
        if (!force) {
          const existing = await probe(runtime, endpoint);
          if (existing.exitCode === 0) {
            if (reuseHealthy) return { endpoint, reused: true };
            const sourceId = runtimeId(runtime);
            const checkInstall = await wslRun(
              ["-d", DISTRO_NAME, "--user", "root", "--", "sh", "-c", `printf '%s|' "$(cat ${RUNTIME_DIR}/source-id 2>/dev/null)"; cat ${STATE_DIR}/config-version 2>/dev/null || true`],
              { timeout: 5000 },
            ).catch(() => null);
            if (checkInstall && checkInstall.exitCode === 0 && checkInstall.stdout.trim() === `${sourceId}|${CONFIG_VERSION}`) {
              upToDate = true;
            }
          }
        }

        if (upToDate) {
          await register();
          return { endpoint, reused: true };
        }

        onProgress?.({
          phase: "gateway",
          message: "Starting the local OpenShell FUSE gateway...",
        });
        await provision(runtime, { restart: force });
        await wait(runtime, endpoint);
        await register();
        return { endpoint, reused: false };
      })().finally(() => {
        startupPromise = null;
      });
    }
    return startupPromise;
  };
}

const ensureGateway = createGatewayEnsurer();

/**
 * Start or reuse the app-owned paired FUSE gateway. Routine checks reuse a
 * healthy service. Installation, upgrade, and explicit recovery own restarts.
 */
export async function ensureManagedFuseGateway(options = {}) {
  return ensureGateway(options);
}

export const __testing = {
  createGatewayEnsurer,
  resolveDistroRuntime,
  runtimeDigestCommand,
  runtimeId,
  gatewayToml,
  resolvedEndpoint,
  systemdUnit,
};

