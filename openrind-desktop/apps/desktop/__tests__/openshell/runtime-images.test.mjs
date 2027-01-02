import assert from "node:assert/strict";
import test from "node:test";

import {
  BROWSER_POD_LOCAL_IMAGE,
  BROWSER_POD_REMOTE_IMAGE,
  FUSE_IMAGE_CONTRACT,
  FUSE_LOCAL_IMAGE,
  FUSE_REMOTE_IMAGE,
  downloadLatestFuseImage,
  downloadLatestRuntimeImages,
} from "../../electron/openshell/runtime-images.mjs";

const SANDBOX_ID = `sha256:${"a".repeat(64)}`;
const BROWSER_ID = `sha256:${"b".repeat(64)}`;

test("latest runtime download pulls, validates, and tags both images", async () => {
  const calls = [];
  const progress = [];
  let ensureCount = 0;
  const run = async (args) => {
    calls.push(args);
    if (args.includes("pull")) return { exitCode: 0, stdout: "Downloaded", stderr: "" };
    if (args.includes("inspect")) {
      const sandbox = args.includes(FUSE_REMOTE_IMAGE);
      return {
        exitCode: 0,
        stdout: sandbox ? `${SANDBOX_ID}|${FUSE_IMAGE_CONTRACT}` : BROWSER_ID,
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  const result = await downloadLatestRuntimeImages({
    run,
    ensureDistro: async () => { ensureCount += 1; },
    onProgress: (event) => progress.push(event),
  });

  assert.equal(ensureCount, 1);
  assert.deepEqual(result, {
    sandbox: { remoteImage: FUSE_REMOTE_IMAGE, localImage: FUSE_LOCAL_IMAGE, id: SANDBOX_ID },
    browser: { remoteImage: BROWSER_POD_REMOTE_IMAGE, localImage: BROWSER_POD_LOCAL_IMAGE, id: BROWSER_ID },
  });
  const pulls = calls.filter((args) => args.includes("pull")).map((args) => args.at(-1));
  assert.deepEqual(pulls, [FUSE_REMOTE_IMAGE, BROWSER_POD_REMOTE_IMAGE]);
  const tags = calls.filter((args) => args.includes("tag")).map((args) => args.slice(-2));
  assert.deepEqual(tags, [
    [FUSE_REMOTE_IMAGE, FUSE_LOCAL_IMAGE],
    [BROWSER_POD_REMOTE_IMAGE, BROWSER_POD_LOCAL_IMAGE],
  ]);
  const browserInspect = calls.find((args) => args.includes("inspect") && args.includes(BROWSER_POD_REMOTE_IMAGE));
  assert.equal(browserInspect.at(-1), "{{.Id}}");
  assert.equal(progress.at(-1).percent, 100);
});

test("Docker output objects produce monotonic progress for both images", async () => {
  const progress = [];
  const run = async (args, options) => {
    if (args.includes("pull")) {
      options.onOutput({
        stream: "stdout",
        text: "abc123: Pulling fs layer\rabc123: Downloading 50MiB / 100MiB\rabc123: Download complete\rabc123: Extracting 50MiB / 100MiB\rabc123: Pull complete\r",
      });
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (args.includes("inspect")) {
      const sandbox = args.includes(FUSE_REMOTE_IMAGE);
      return {
        exitCode: 0,
        stdout: sandbox ? `${SANDBOX_ID}|${FUSE_IMAGE_CONTRACT}` : BROWSER_ID,
        stderr: "",
      };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  await downloadLatestRuntimeImages({
    run,
    ensureDistro: async () => {},
    onProgress: (event) => progress.push(event),
  });

  const percents = progress.map((event) => event.percent);
  assert.equal(percents[0], 0);
  assert.equal(percents.at(-1), 100);
  assert.deepEqual(percents, [...percents].sort((left, right) => left - right));
  assert.ok(percents.some((value) => value > 0 && value < 60));
  assert.ok(percents.some((value) => value > 60 && value < 100));
  assert.ok(progress.some((event) => event.message.includes("50MiB / 100MiB")));
});

test("sandbox download rejects an outdated image contract before tagging", async () => {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    if (args.includes("pull")) return { exitCode: 0, stdout: "", stderr: "" };
    if (args.includes("inspect")) {
      return { exitCode: 0, stdout: `${SANDBOX_ID}|fuse-haloop-required-v29-browser-client`, stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  await assert.rejects(
    downloadLatestFuseImage({ run, ensureDistro: async () => {} }),
    /fuse-haloop-required-v31-atomic-guidance is required/,
  );
  assert.equal(calls.some((args) => args.includes("tag")), false);
});

test("registry failures include the image and stop the update", async () => {
  const run = async () => ({ exitCode: 1, stdout: "", stderr: "registry unavailable" });
  await assert.rejects(
    downloadLatestFuseImage({ run, ensureDistro: async () => {} }),
    /sandbox:fuse: registry unavailable/,
  );
});


test("large layers carry more progress weight than small completed layers", async () => {
  const progress = [];
  let discoveryPercent = null;
  const run = async (args, options) => {
    if (args.includes("pull")) {
      options.onOutput({
        stream: "stdout",
        text: [
          "aaaaaa: Pulling fs layer",
          "bbbbbb: Pulling fs layer",
          "aaaaaa: Downloading 10MiB / 10MiB",
          "aaaaaa: Download complete",
          "aaaaaa: Extracting 10MiB / 10MiB",
          "aaaaaa: Pull complete",
          "bbbbbb: Downloading 0MiB / 1000MiB",
        ].join("\r"),
      });
      discoveryPercent = progress.at(-1).percent;
      options.onOutput({
        stream: "stdout",
        text: "bbbbbb: Downloading 500MiB / 1000MiB",
      });
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (args.includes("inspect")) {
      return { exitCode: 0, stdout: `${SANDBOX_ID}|${FUSE_IMAGE_CONTRACT}`, stderr: "" };
    }
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  await downloadLatestFuseImage({
    run,
    ensureDistro: async () => {},
    progressStart: 0,
    progressEnd: 60,
    onProgress: (event) => progress.push(event),
  });

  assert.ok(discoveryPercent <= 3);
  assert.ok(progress.some((event) => event.percent > discoveryPercent && event.percent < 58));
  assert.deepEqual(progress.slice(-3).map((event) => event.percent), [58, 59, 60]);
});

test("slow registry pulls and local tagging get practical timeouts", async () => {
  const observed = [];
  const run = async (args, options) => {
    if (args.includes("pull")) {
      observed.push({ command: "pull", options });
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (args.includes("inspect")) {
      return { exitCode: 0, stdout: `${SANDBOX_ID}|${FUSE_IMAGE_CONTRACT}`, stderr: "" };
    }
    if (args.includes("tag")) observed.push({ command: "tag", options });
    return { exitCode: 0, stdout: "", stderr: "" };
  };

  await downloadLatestFuseImage({ run, ensureDistro: async () => {} });

  const pull = observed.find((entry) => entry.command === "pull");
  const tag = observed.find((entry) => entry.command === "tag");
  assert.equal(pull.options.timeout, 30 * 60_000);
  assert.equal(tag.options.timeout, 60_000);
  assert.equal(tag.options.retries, 1);
});
