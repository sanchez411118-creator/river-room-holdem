import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { assembleWeb } from "./web.mjs";

const execute = promisify(execFile);
const root = dirname(fileURLToPath(import.meta.url));
const env = process.env;
const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
assert.ok(sdk || (env.ANDROID_BUILD_TOOLS && env.ANDROID_JAR), "Set ANDROID_HOME to your Android SDK directory.");
assert.ok(env.JAVA_HOME, "Set JAVA_HOME to a JDK 17 or later.");
const tools = env.ANDROID_BUILD_TOOLS || join(sdk, "build-tools", "36.0.0");
const androidJar = env.ANDROID_JAR || join(sdk, "platforms", "android-36", "android.jar");
const suffix = process.platform === "win32" ? ".exe" : "";
const javaTool = name => join(env.JAVA_HOME, "bin", name + suffix);
const sdkTool = name => join(tools, name + suffix);
const outputDir = resolve(env.RIVER_APK_OUT || join(root, "build"));
const signed = Boolean(env.RIVER_KEYSTORE);
if (signed) assert.ok(env.RIVER_KEY_ALIAS && env.RIVER_STORE_PASS, "Signing requires RIVER_KEY_ALIAS and RIVER_STORE_PASS.");
const outputName = signed ? "River Room.apk" : "River Room-unsigned.apk";
const stageRoot = join(outputDir, ".work");
const manifest = join(root, "app", "AndroidManifest.xml");

async function run(command, args, cwd) {
  try {
    return await execute(command, args, { cwd, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  } catch (error) {
    if (error.stderr) console.error(error.stderr.toString().trim());
    throw new Error(command + " failed (" + error.code + ").");
  }
}

await Promise.all([androidJar, javaTool("javac"), sdkTool("aapt"), sdkTool("aapt2"),
  sdkTool("zipalign"), join(tools, "lib", "d8.jar")].map(path => access(path)));
await mkdir(stageRoot, {recursive: true});
const stage = await mkdtemp(join(stageRoot, "apk-"));
try {
  const classes = join(stage, "classes"), generated = join(stage, "generated"), dex = join(stage, "dex");
  const assets = join(stage, "assets");
  const resources = join(stage, "resources.zip");
  const unsigned = join(stage, "unsigned.apk"), aligned = join(stage, "aligned.apk");
  await Promise.all([classes, generated, dex].map(path => mkdir(path)));
  await Promise.all([
    assembleWeb(join(assets, "table")),
    run(sdkTool("aapt2"), ["compile", "--dir", join(root, "app", "res"), "-o", resources]),
  ]);
  await run(sdkTool("aapt2"), ["link", "-I", androidJar, "--manifest", manifest,
    "--java", generated, "-o", unsigned, resources]);
  // Windows AAPT2 can store native separators under -A. Give AAPT explicit ZIP entry names.
  const assetNames = (await readdir(assets, {recursive: true, withFileTypes: true}))
    .filter(entry => entry.isFile())
    .map(entry => relative(stage, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
  for (let start = 0; start < assetNames.length; start += 100) {
    await run(sdkTool("aapt"), ["add", unsigned, ...assetNames.slice(start, start + 100)], stage);
  }
  const packageDir = join("com", "riverroom", "holdem");
  await run(javaTool("javac"), ["-encoding", "UTF-8", "--release", "8", "-classpath", androidJar, "-d", classes,
    join(generated, packageDir, "R.java"), join(root, "app", "java", packageDir, "MainActivity.java")]);
  const inputs = (await readdir(classes, {recursive: true})).filter(file => file.endsWith(".class")).map(file => join(classes, file));
  await run(javaTool("java"), ["-cp", join(tools, "lib", "d8.jar"), "com.android.tools.r8.D8", "--release",
    "--lib", androidJar, "--min-api", "26", "--output", dex, ...inputs]);
  await run(sdkTool("aapt"), ["add", "-f", unsigned, "classes.dex"], dex);
  await run(sdkTool("zipalign"), ["-f", "4", unsigned, aligned]);
  let candidate = aligned;
  if (signed) {
    candidate = join(stage, "signed.apk");
    const signer = (...args) => run(javaTool("java"), ["-jar", join(tools, "lib", "apksigner.jar"), ...args]);
    await signer("sign", "--ks", env.RIVER_KEYSTORE, "--ks-key-alias", env.RIVER_KEY_ALIAS,
      "--ks-pass", "env:RIVER_STORE_PASS", ...(env.RIVER_KEY_PASS ? ["--key-pass", "env:RIVER_KEY_PASS"] : []),
      "--v1-signing-enabled", "false", "--v2-signing-enabled", "true", "--v3-signing-enabled", "true",
      "--v4-signing-enabled", "false", "--out", candidate, aligned);
    const {stdout} = await signer("verify", "--verbose", "--print-certs", candidate);
    assert.match(stdout, /Verified using v2 scheme.*true/);
    assert.match(stdout, /Verified using v3 scheme.*true/);
    if (env.RIVER_SIGNER_SHA256) {
      assert.equal(stdout.match(/Signer #1 certificate SHA-256 digest: ([a-f0-9]+)/i)?.[1].toLowerCase(),
        env.RIVER_SIGNER_SHA256.toLowerCase().replaceAll(":", ""), "Unexpected signing certificate");
    }
  }
  const {stdout} = await run(sdkTool("aapt2"), ["dump", "badging", candidate]);
  const input = await readFile(manifest, "utf8");
  const code = input.match(/android:versionCode="(\d+)"/)[1];
  const version = input.match(/android:versionName="([^"]+)"/)[1];
  assert.ok(stdout.includes("package: name='com.riverroom.holdem' versionCode='" + code + "' versionName='" + version + "'"));
  assert.match(stdout, /launchable-activity: name='com\.riverroom\.holdem\.MainActivity'/);
  await run(sdkTool("zipalign"), ["-c", "4", candidate]);
  await run(javaTool("java"), [join(root, "VerifyApkAssets.java"), candidate, assets]);
  const final = join(outputDir, outputName);
  await rename(candidate, final);
  console.log(final);
} finally {
  await rm(stage, {recursive: true, force: true});
}
