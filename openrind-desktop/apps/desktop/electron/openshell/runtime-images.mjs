import { DISTRO_NAME, ensureDistroRunning, wslRun } from "./wsl.mjs";

export const FUSE_REMOTE_IMAGE = "ghcr.io/pavitra-programmers/openeral/sandbox:fuse";
export const BROWSER_POD_REMOTE_IMAGE = "ghcr.io/pavitra-programmers/openeral/browser-pod:latest";
export const FUSE_LOCAL_IMAGE = "openrind-shell-fuse:local";
export const BROWSER_POD_LOCAL_IMAGE = "openrind-browser-pod:latest";
export const FUSE_IMAGE_CONTRACT = "fuse-haloop-required-v30-sandbox-keys";

function errorDetail(result) {
  return String(result?.stderr || result?.stdout || "no output").trim().slice(0, 500);
}

async function inspectImage(image, run, options) {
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

async function pullImage({ image, localImage, requiredContract, onProgress, signal, run }) {
  onProgress?.({ phase: "images", message: `Downloading the latest ${image} image…`, percent: 20 });
  let lastMessage = "";
  const pulled = await run(
    ["-d", DISTRO_NAME, "--", "docker", "pull", image],
    {
      timeout: 10 * 60_000,
      signal,
      onOutput: (chunk) => {
        const lines = String(chunk).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const activeLine = lines.at(-1);
        if (!activeLine || !/Downloading|Extracting|Pull complete|Download complete|Image is up to date/.test(activeLine)) return;
        const message = `Downloading ${image}: ${activeLine}`;
        if (message === lastMessage) return;
        lastMessage = message;
        onProgress?.({ phase: "images", message });
      },
    },
  );
  if (pulled.exitCode !== 0) {
    throw new Error(`Could not download ${image}: ${errorDetail(pulled)}`);
  }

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

  const tagged = await run(
    ["-d", DISTRO_NAME, "--", "docker", "tag", image, localImage],
    { timeout: 15_000, signal },
  );
  if (tagged.exitCode !== 0) {
    throw new Error(`Could not tag ${image} as ${localImage}: ${errorDetail(tagged)}`);
  }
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
    run,
  });
}

export async function downloadLatestRuntimeImages(options = {}) {
  const ensureDistro = options.ensureDistro ?? ensureDistroRunning;
  await ensureDistro();
  const ready = async () => {};
  const sandbox = await downloadLatestFuseImage({ ...options, ensureDistro: ready });
  options.onProgress?.({ phase: "images", message: "Latest sandbox image is ready.", percent: 60 });
  const browser = await downloadLatestBrowserPodImage({ ...options, ensureDistro: ready });
  options.onProgress?.({
    phase: "images",
    message: "Latest sandbox and browser images are ready.",
    percent: 100,
  });
  return { sandbox, browser };
}
