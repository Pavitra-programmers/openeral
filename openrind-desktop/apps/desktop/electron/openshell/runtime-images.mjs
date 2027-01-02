import { DISTRO_NAME, ensureDistroRunning, wslRun } from "./wsl.mjs";

export const FUSE_REMOTE_IMAGE = "ghcr.io/pavitra-programmers/openeral/sandbox:fuse";
export const BROWSER_POD_REMOTE_IMAGE = "ghcr.io/pavitra-programmers/openeral/browser-pod:latest";
export const FUSE_LOCAL_IMAGE = "openrind-shell-fuse:local";
export const BROWSER_POD_LOCAL_IMAGE = "openrind-browser-pod:latest";
export const FUSE_IMAGE_CONTRACT = "fuse-haloop-required-v31-atomic-guidance";

function errorDetail(result) {
  return String(result?.stderr || result?.stdout || "no output").trim().slice(0, 500);
}

function inspectImage(image, run, options) {
  return run(
    [
      "-d",
      DISTRO_NAME,
      "--",
      "docker",
      "image",
      "inspect",
      image,
      "--format",
      options.requiredContract
        ? '{{.Id}}|{{if .Config.Labels}}{{index .Config.Labels "com.openrind.desktop.fuse-contract"}}{{end}}'
        : "{{.Id}}",
    ],
    { timeout: 20_000, signal: options.signal },
  );
}

function byteSize(value, unit) {
  const units = {
    b: 1,
    kb: 1000,
    mb: 1000 ** 2,
    gb: 1000 ** 3,
    tb: 1000 ** 4,
    kib: 1024,
    mib: 1024 ** 2,
    gib: 1024 ** 3,
    tib: 1024 ** 4,
  };
  return Number(value) * (units[String(unit).toLowerCase()] ?? 1);
}

function createDockerPullProgress(image, onProgress, startPercent, endPercent) {
  const layers = new Map();
  let lastPercent = startPercent;
  let lastMessage = "";

  return (chunk) => {
    const report = (activeLine) => {
      const ratios = [...layers.values()].map((state) => {
        if (state.complete) return { ratio: 1, weight: Math.max(state.downloadTotal, state.extractTotal) };
        const download = state.downloadComplete
          ? 1
          : state.downloadTotal > 0
            ? Math.min(1, state.downloadCurrent / state.downloadTotal)
            : 0;
        const extract = state.extractTotal > 0
          ? Math.min(1, state.extractCurrent / state.extractTotal)
          : 0;
        return {
          ratio: download * 0.65 + extract * 0.35,
          weight: Math.max(state.downloadTotal, state.extractTotal),
        };
      });
      const weighted = ratios.filter((state) => state.weight > 0);
      const fraction = weighted.length
        ? weighted.reduce((total, state) => total + state.ratio * state.weight, 0) /
          weighted.reduce((total, state) => total + state.weight, 0)
        : ratios.length
          ? ratios.reduce((total, state) => total + state.ratio, 0) / ratios.length
          : 0;
      const pullRange = endPercent - startPercent - 3;
      const awaitingLayerSize = [...layers.values()].some(
        (state) => !state.complete && state.downloadTotal <= 0 && state.extractTotal <= 0,
      );
      const discoveryCap = startPercent + Math.max(1, Math.round(pullRange * 0.05));
      const calculated = Math.round(startPercent + pullRange * fraction);
      const percent = Math.min(
        Math.max(startPercent, endPercent - 3),
        awaitingLayerSize ? discoveryCap : Number.POSITIVE_INFINITY,
        Math.max(lastPercent, calculated),
      );
      const message = `Downloading ${image}: ${activeLine}`;
      const statusUpdate = !/\b(?:Downloading|Extracting)\b/i.test(activeLine);
      if (percent === lastPercent && !statusUpdate) return;
      if (message === lastMessage && percent === lastPercent) return;
      lastMessage = message;
      lastPercent = percent;
      onProgress?.({ phase: "images", message, percent });
    };

    const text = typeof chunk === "string" ? chunk : String(chunk?.text ?? "");
    const lines = text.split(/\r\n|\r|\n/).map((line) => line.trim()).filter(Boolean);
    let matched = false;
    for (const line of lines) {
      const match = /^([a-f0-9]{6,}):\s+(Pulling fs layer|Waiting|Downloading|Extracting|Download complete|Pull complete|Already exists)\b(.*)$/i.exec(line);
      if (!match) continue;
      matched = true;
      const [, id, rawStatus, detail] = match;
      const status = rawStatus.toLowerCase();
      const state = layers.get(id) ?? {
        downloadCurrent: 0,
        downloadTotal: 0,
        downloadComplete: false,
        extractCurrent: 0,
        extractTotal: 0,
        complete: false,
      };
      layers.set(id, state);
      if (status === "downloading" || status === "extracting") {
        const size = /([\d.]+)\s*([KMGT]?i?B|B)\s*\/\s*([\d.]+)\s*([KMGT]?i?B|B)/i.exec(detail);
        if (size) {
          const current = byteSize(size[1], size[2]);
          const total = byteSize(size[3], size[4]);
          if (status === "downloading") {
            state.downloadCurrent = current;
            state.downloadTotal = total;
          } else {
            state.extractCurrent = current;
            state.extractTotal = total;
          }
        }
      } else if (status === "download complete") {
        state.downloadComplete = true;
      } else if (status === "pull complete" || status === "already exists") {
        state.complete = true;
      }
      report(line);
    }
    if (!matched) {
      const statusLine = [...lines].reverse().find((line) => /Image is up to date|Downloaded newer image/i.test(line));
      if (statusLine) report(statusLine);
    }
  };
}

async function pullImage({
  image,
  localImage,
  requiredContract,
  onProgress,
  signal,
  run,
  progressStart = 0,
  progressEnd = 100,
}) {
  onProgress?.({ phase: "images", message: `Downloading the latest ${image} image…`, percent: progressStart });
  const reportProgress = createDockerPullProgress(image, onProgress, progressStart, progressEnd);
  const pulled = await run(
    ["-d", DISTRO_NAME, "--", "docker", "pull", image],
    { timeout: 30 * 60_000, signal, onOutput: reportProgress },
  );
  if (pulled.exitCode !== 0) {
    throw new Error(`Could not download ${image}: ${errorDetail(pulled)}`);
  }

  onProgress?.({ phase: "images", message: `Validating ${image}…`, percent: progressEnd - 2 });
  const inspected = await inspectImage(image, run, { signal, requiredContract });
  if (inspected.exitCode !== 0) {
    throw new Error(`Docker could not inspect ${image}: ${errorDetail(inspected)}`);
  }
  const [id, contract] = inspected.stdout.trim().split("|");
  if (!/^sha256:[0-9a-f]{64}$/.test(id)) {
    throw new Error(`Docker returned an invalid image id for ${image}.`);
  }
  if (requiredContract && contract !== requiredContract) {
    throw new Error(
      `The downloaded sandbox image has contract ${contract || "none"}; ${requiredContract} is required.`,
    );
  }

  onProgress?.({ phase: "images", message: `Preparing ${localImage}…`, percent: progressEnd - 1 });
  const tagged = await run(
    ["-d", DISTRO_NAME, "--", "docker", "tag", image, localImage],
    { timeout: 60_000, retries: 1, signal },
  );
  if (tagged.exitCode !== 0) {
    throw new Error(`Could not tag ${image} as ${localImage}: ${errorDetail(tagged)}`);
  }
  onProgress?.({ phase: "images", message: `${image} is ready.`, percent: progressEnd });
  return { remoteImage: image, localImage, id };
}

export async function downloadLatestFuseImage(options = {}) {
  const run = options.run ?? wslRun;
  await (options.ensureDistro ?? ensureDistroRunning)();
  return pullImage({
    image: options.image ?? FUSE_REMOTE_IMAGE,
    localImage: FUSE_LOCAL_IMAGE,
    requiredContract: FUSE_IMAGE_CONTRACT,
    onProgress: options.onProgress,
    signal: options.signal,
    progressStart: options.progressStart,
    progressEnd: options.progressEnd,
    run,
  });
}

export async function downloadLatestBrowserPodImage(options = {}) {
  const run = options.run ?? wslRun;
  await (options.ensureDistro ?? ensureDistroRunning)();
  return pullImage({
    image: BROWSER_POD_REMOTE_IMAGE,
    localImage: BROWSER_POD_LOCAL_IMAGE,
    requiredContract: null,
    onProgress: options.onProgress,
    signal: options.signal,
    progressStart: options.progressStart,
    progressEnd: options.progressEnd,
    run,
  });
}

export async function downloadLatestRuntimeImages(options = {}) {
  const ensureDistro = options.ensureDistro ?? ensureDistroRunning;
  await ensureDistro();
  const ready = async () => {};
  const sandbox = await downloadLatestFuseImage({
    ...options,
    ensureDistro: ready,
    progressStart: 0,
    progressEnd: 60,
  });
  const browser = await downloadLatestBrowserPodImage({
    ...options,
    ensureDistro: ready,
    progressStart: 60,
    progressEnd: 100,
  });
  return { sandbox, browser };
}
