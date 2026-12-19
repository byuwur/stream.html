/*
 * File: __tests__/upload-php.cjs
 * Desc: Real PHP multipart requests with deterministic cURL substitutes and external provider fixtures.
 * Deps: node:assert/strict, node:fs/promises, node:os, node:path, node:net, node:child_process, node:test, node:crypto.
 * Copyright (c) 2026 Andrés Trujillo [Mateus] @byUwUr
 */
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn, execFileSync } = require("node:child_process");
const test = require("node:test");
const root = path.join(__dirname, "..");
const php = process.env.PHP_BINARY || "php";
const HOSTED_URL = "https://images.example.test/view?id=sample";
const successBody = JSON.stringify({ url: HOSTED_URL });

// ===== PHP FIXTURES =====
/** Run PHP without Xdebug logging, preserving the owning installation's extensions. */
function runPHP(code, env = process.env) {
  return execFileSync(php, ["-d", "xdebug.mode=off", "-r", code], { env, encoding: "utf8" });
}

test("PHP upload disables Catbox and supports developer-configured image hosts", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "stream-upload-php-"));
  const mode = path.join(temp, "mode.json");
  const capture = path.join(temp, "capture.json");
  const errorLog = path.join(temp, "error.log");
  const router = path.join(temp, "router.php");
  const configuredProvider = path.join(temp, "configured-upload.php");
  // A future host has its own endpoint, multipart file field, fixed fields, and JSON response.
  const source = (await fs.readFile(path.join(root, "upload_image.php"), "utf8")).replace(
    "$providers = [",
    `$providers = [
    'custom' => [
      'name' => 'Test host', 'enabled' => true, 'explicit' => true,
      'endpoint' => 'https://uploads.example.test/api.php', 'file' => 'asset',
      'fields' => ['operation' => 'store'],
      'parse' => static function (string $response): ?string {
        $data = json_decode($response, true);
        return is_string($data['url'] ?? null) ? $data['url'] : null;
      }
    ],`
  );
  await fs.writeFile(configuredProvider, source);
  const privateProvider = path.join(temp, "private-upload.php");
  await fs.writeFile(privateProvider, source.replaceAll("'explicit' => true", "'explicit' => false"));
  // Disabled built-ins can be substituted in PHP 8. The production endpoint has no mock URL or bypass.
  await fs.writeFile(
    router,
    `<?php
    function curl_init($url) { $GLOBALS['upstream'] = $url; return new stdClass(); }
    function curl_setopt_array($request, $options) { $GLOBALS['options'] = $options; return true; }
    function curl_exec($request) {
      $mode = json_decode(file_get_contents(getenv('STREAM_TEST_MODE')), true);
      $file = $GLOBALS['options'][CURLOPT_POSTFIELDS]['asset'];
      $GLOBALS['attempts'] = ($GLOBALS['attempts'] ?? 0) + 1;
      file_put_contents(getenv('STREAM_TEST_CAPTURE'), json_encode([
        'attempts' => $GLOBALS['attempts'],
        'url' => $GLOBALS['upstream'], 'operation' => $GLOBALS['options'][CURLOPT_POSTFIELDS]['operation'],
        'userhash' => $GLOBALS['options'][CURLOPT_POSTFIELDS]['userhash'] ?? null,
        'mime' => $file->getMimeType(), 'name' => $file->getPostFilename(),
        'hash' => hash_file('sha256', $file->getFilename()),
        'verifyPeer' => $GLOBALS['options'][CURLOPT_SSL_VERIFYPEER], 'verifyHost' => $GLOBALS['options'][CURLOPT_SSL_VERIFYHOST],
        'redirects' => $GLOBALS['options'][CURLOPT_FOLLOWLOCATION], 'protocols' => $GLOBALS['options'][CURLOPT_PROTOCOLS],
        'http11' => $GLOBALS['options'][CURLOPT_HTTP_VERSION] === CURL_HTTP_VERSION_1_1,
        'userAgent' => $GLOBALS['options'][CURLOPT_USERAGENT] ?? null,
        'connectTimeout' => $GLOBALS['options'][CURLOPT_CONNECTTIMEOUT], 'timeout' => $GLOBALS['options'][CURLOPT_TIMEOUT]
      ]));
      if (!isset($mode['body'])) return false;
      $body = $mode['body'];
      return $GLOBALS['options'][CURLOPT_WRITEFUNCTION]($request, $body) === strlen($body);
    }
    function curl_errno($request) { return json_decode(file_get_contents(getenv('STREAM_TEST_MODE')), true)['errno'] ?? 0; }
    function curl_error($request) { return json_decode(file_get_contents(getenv('STREAM_TEST_MODE')), true)['error'] ?? ''; }
    function curl_getinfo($request, $option) { return json_decode(file_get_contents(getenv('STREAM_TEST_MODE')), true)['status'] ?? 200; }
    $_SERVER['SCRIPT_FILENAME'] = __FILE__;
    $settings = json_decode(file_get_contents(getenv('STREAM_TEST_MODE')), true);
    require (($settings['production'] ?? false)
      ? ${JSON.stringify(path.join(root, "upload_image.php").replaceAll("\\", "/"))}
      : (($settings['privateProvider'] ?? false)
        ? ${JSON.stringify(privateProvider.replaceAll("\\", "/"))}
        : ${JSON.stringify(configuredProvider.replaceAll("\\", "/"))}));
    putenv('STREAM_UPLOAD_PROVIDER=' . ($settings['defaultProvider'] ?? ''));
    putenv('STREAM_CATBOX_USERHASH=' . ($settings['serverUserhash'] ?? ''));
    upload_image();
  `
  );
  const socket = net.createServer();
  await new Promise((resolve) => socket.listen(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const env = {
    ...process.env,
    STREAM_UPLOAD_RATE_DIR: path.join(temp, "rate"),
    STREAM_TEST_MODE: mode,
    STREAM_TEST_CAPTURE: capture
  };
  const server = spawn(
    php,
    [
      "-d",
      "xdebug.mode=off",
      "-d",
      "display_errors=0",
      "-d",
      `error_log=${errorLog}`,
      "-d",
      `upload_tmp_dir=${temp}`,
      "-d",
      "upload_max_filesize=9M",
      "-d",
      "post_max_size=10M",
      "-d",
      "memory_limit=256M",
      "-d",
      "disable_functions=curl_init,curl_setopt_array,curl_exec,curl_errno,curl_error,curl_getinfo",
      "-S",
      `127.0.0.1:${port}`,
      "-t",
      root,
      router
    ],
    { env, stdio: ["ignore", "ignore", "pipe"] }
  );
  let logs = "";
  server.stderr.on("data", (data) => {
    logs += data;
  });
  const url = `http://127.0.0.1:${port}/upload_image.php`;
  // ===== UPLOAD REQUESTS =====
  /** Set a deterministic upstream response and clear only this external fixture's limiter. */
  async function reset(value = { body: successBody }) {
    await fs.writeFile(mode, JSON.stringify({ defaultProvider: "custom", ...value }));
    await fs.writeFile(errorLog, "");
    await fs.rm(capture, { force: true });
    await fs.mkdir(env.STREAM_UPLOAD_RATE_DIR, { recursive: true });
    await fs.writeFile(path.join(env.STREAM_UPLOAD_RATE_DIR, "clients.json"), "{}");
  }
  /** Send real multipart bytes through PHP's upload parser. */
  async function upload(buffer, type = "image/png", name = "image.png", extra = {}, fields = {}) {
    const body = new FormData();
    body.append("fileToUpload", new Blob([buffer], { type }), name);
    for (const [field, value] of Object.entries(fields)) body.append(field, value);
    // Client-controlled destinations and operation types must be ignored.
    body.append("reqtype", "urlupload");
    body.append("url", "http://127.0.0.1/private");
    const response = await fetch(url, { method: "POST", body, ...extra });
    const text = await response.text();
    assert.equal(response.headers.get("access-control-allow-origin"), "*");
    assert.equal(response.headers.get("access-control-expose-headers"), "Retry-After, X-Upload-Diagnostic");
    assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.doesNotMatch(text, /Warning:|Fatal error:|router\.php|tmp_name/i);
    return { response, text };
  }
  try {
    await reset();
    for (let attempt = 0; ; attempt++) {
      try {
        await fetch(url);
        break;
      } catch (error) {
        if (attempt >= 40 || server.exitCode !== null) throw new Error(`PHP fixture did not start: ${logs}`, { cause: error });
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    const images = JSON.parse(
      runPHP(`$image=imagecreatetruecolor(2,2); $result=[]; foreach(['png','jpeg','webp','gif'] as $type) { ob_start(); ('image'.$type)($image); $result[$type]=base64_encode(ob_get_clean()); } echo json_encode($result);`)
    );
    const png = Buffer.from(images.png, "base64");
    // ===== ENDPOINT BEHAVIOR =====
    await t.test("the shipped endpoint disables every upload host, including direct Catbox requests", async () => {
      for (const [defaultProvider, fields, status] of [
        ["", {}, 503],
        ["catbox", {}, 503],
        ["", { provider: "catbox", enabled: "true", explicit: "true" }, 400],
        ["", { provider: "custom" }, 400]
      ]) {
        await reset({ production: true, defaultProvider });
        const result = await upload(png, "image/png", "image.png", {}, fields);
        assert.equal(result.response.status, status);
        await assert.rejects(fs.access(capture), { code: "ENOENT" });
      }
    });
    await t.test("methods, preflight, missing uploads, and malformed multipart", async () => {
      await reset();
      const get = await fetch(url);
      assert.equal(get.status, 405);
      assert.equal(get.headers.get("allow"), "POST, OPTIONS");
      const preflight = await fetch(url, {
        method: "OPTIONS",
        headers: { Origin: "null", "Access-Control-Request-Method": "POST" }
      });
      assert.equal(preflight.status, 204);
      assert.equal(preflight.headers.get("access-control-allow-origin"), "*");
      assert.equal(preflight.headers.get("access-control-expose-headers"), "Retry-After, X-Upload-Diagnostic");
      assert.equal(preflight.headers.get("access-control-allow-credentials"), null);
      assert.equal((await fetch(url, { method: "POST" })).status, 400);
      assert.equal((await fetch(url, { method: "POST", body: new FormData() })).status, 400);
      assert.equal(
        (
          await fetch(url, {
            method: "POST",
            body: "broken",
            headers: { "Content-Type": "multipart/form-data; boundary=absent" }
          })
        ).status,
        400
      );
      const nested = new FormData();
      nested.append("fileToUpload[]", new Blob([png], { type: "image/png" }), "image.png");
      assert.equal((await fetch(url, { method: "POST", body: nested })).status, 400);
    });
    await t.test("four formats and animated GIF forward original bytes under canonical names", async () => {
      const animated = Buffer.from("47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030100000021f904000a0000002c000000000100010000020244010021f904000a0000002c00000000010001000002024c01003b", "hex");
      for (const [type, buffer] of [...Object.entries(images).map(([type, value]) => [type, Buffer.from(value, "base64")]), ["gif", animated]]) {
        await reset();
        const { response, text } = await upload(buffer, `image/${type}`, "untrusted.php");
        assert.equal(response.status, 200, `${type}: ${text}`);
        assert.equal(text, HOSTED_URL);
        assert.equal(response.headers.get("x-upload-diagnostic"), null);
        const forwarded = JSON.parse(await fs.readFile(capture));
        assert.equal(forwarded.attempts, 1, "The local HTTP helper sends each upload once");
        assert.equal(forwarded.hash, require("node:crypto").createHash("sha256").update(buffer).digest("hex"));
        assert.equal(forwarded.url, "https://uploads.example.test/api.php");
        assert.equal(forwarded.operation, "store");
        assert.equal(forwarded.userhash, null, "Uploads are always anonymous");
        assert.equal(forwarded.mime, `image/${type}`);
        assert.equal(forwarded.name, `image.${type === "jpeg" ? "jpg" : type}`);
        assert.equal(forwarded.verifyPeer, true);
        assert.equal(forwarded.verifyHost, 2);
        assert.equal(forwarded.redirects, false);
        assert.equal(forwarded.http11, true, "Upstream uploads avoid the observed HTTP/2 stream failure");
        assert.equal(forwarded.userAgent, "stream.HTML (https://stream.byuwur.co/)", "Requests identify the uploader");
        assert.ok(forwarded.connectTimeout > 0 && forwarded.timeout <= 40);
      }
    });
    await t.test("provider IDs use developer endpoints and explicit choices override server defaults", async () => {
      await reset({ defaultProvider: "custom", body: successBody });
      assert.equal((await upload(png)).response.status, 200);
      assert.equal(JSON.parse(await fs.readFile(capture)).url, "https://uploads.example.test/api.php");
      for (const defaultProvider of ["not-configured", "0"]) {
        await reset({ defaultProvider, body: successBody });
        assert.equal((await upload(png)).response.status, 503, "An unavailable server default fails closed");
        await assert.rejects(fs.access(capture), { code: "ENOENT" });
      }
      const selected = await upload(png, "image/png", "image.png", {}, { provider: "custom", endpoint: "http://127.0.0.1/private" });
      assert.equal(selected.response.status, 200, selected.text);
      const forwarded = JSON.parse(await fs.readFile(capture));
      assert.equal(forwarded.url, "https://uploads.example.test/api.php");
      assert.equal(forwarded.operation, "store");
      for (const fields of [{ provider: "gofile" }, { provider: "https://catbox.moe/user/api.php" }, { provider: "" }, { "provider[]": "catbox" }]) {
        await reset();
        const rejected = await upload(png, "image/png", "image.png", {}, fields);
        assert.equal(rejected.response.status, 400);
        assert.equal(rejected.text, "Unsupported or disabled image provider.");
        await assert.rejects(fs.access(capture), { code: "ENOENT" });
      }
      for (const serverUserhash of ["", "server-owned-test-hash"]) {
        await reset({ serverUserhash, body: successBody });
        assert.equal((await upload(png, "image/png", "image.png", {}, { userhash: "client-supplied-hash" })).response.status, 200);
        assert.equal(JSON.parse(await fs.readFile(capture)).userhash, null, "Neither environment variables nor client fields can associate uploads with an account");
        assert.doesNotMatch(await fs.readFile(errorLog, "utf8"), /server-owned-test-hash|client-supplied-hash/, "Credentials are not logged");
      }
    });
    await t.test("empty, unsupported, signature-mismatched, truncated, and oversized files", async () => {
      for (const [buffer, mime, status] of [
        [Buffer.alloc(0), "image/png", 400],
        [Buffer.from("<svg/>"), "image/svg+xml", 415],
        [Buffer.from("not a PNG"), "image/png", 415],
        [png.subarray(0, 28), "image/png", 415],
        [Buffer.alloc(8388609), "image/png", 413]
      ]) {
        await reset();
        assert.equal((await upload(buffer, mime)).response.status, status);
      }
      await reset();
      const boundary = Buffer.concat([png, Buffer.alloc(8388608 - png.length)]);
      assert.equal((await upload(boundary)).response.status, 200, "Exactly 8 MiB is allowed");
      // A valid header with impractical decoded dimensions is rejected before GD allocates pixels.
      const huge = Buffer.from(png);
      huge.writeUInt32BE(20000, 16);
      huge.writeUInt32BE(20000, 20);
      await reset();
      const dimensions = await upload(huge);
      assert.equal(dimensions.response.status, 415);
      assert.match(dimensions.text, /16 megapixels/);
    });
    await t.test("provider status and body survive failures without replaying uploads or rendering HTML", async () => {
      for (const [value, status, diagnostic] of [
        [{ status: 412, body: "Invalid uploader." }, 412, "transport=0; upstream=412"],
        [{ status: 412, body: "No files given." }, 412, "transport=0; upstream=412"],
        [{ status: 412, body: "" }, 412, "transport=0; upstream=412"],
        [
          {
            status: 500,
            body: /* HTML */ `
              <html>
                Provider failure
              </html>
            `
          },
          500,
          "transport=0; upstream=500"
        ],
        [{ status: 500, body: successBody }, 500, "transport=0; upstream=500"],
        [
          {
            status: 403,
            body: /* HTML */ `
              <script>
                window.providerExecuted = true;
              </script>
            `
          },
          403,
          "transport=0; upstream=403"
        ],
        [{ status: 429, body: "Slow down." }, 429, "transport=0; upstream=429"],
        [{ errno: 6, status: 0 }, 502, "transport=6; upstream=0"],
        [{ errno: 7, status: 0 }, 502, "transport=7; upstream=0"],
        [{ errno: 28, status: 0 }, 504, "transport=28; upstream=0"],
        [{ errno: 60, status: 0 }, 502, "transport=60; upstream=0"],
        [{ errno: 56, status: 0, error: "Recv failure: Connection reset by peer", body: "Partial provider reply" }, 502, "transport=56; upstream=0"],
        [{ errno: 92, status: 0 }, 502, "transport=92; upstream=0"],
        [{ status: 302, body: HOSTED_URL }, 502, "transport=0; upstream=302"],
        [{ errno: 23, body: "x".repeat(65537) }, 502, "transport=23; upstream=200"],
        ...[
          /* HTML */ `
            <html>
              Provider error
            </html>
          `,
          "",
          ...["http://images.example.test/image.png", "https://user@images.example.test/image.png", "https://user:password@images.example.test/image.png", "javascript:alert(1)", "/relative/image.png"].map((url) => JSON.stringify({ url }))
        ].map((body) => [{ body }, 502, "transport=0; upstream=200; response=invalid"])
      ]) {
        await reset(value);
        const result = await upload(png);
        assert.equal(result.response.status, status);
        assert.equal(result.response.headers.get("x-upload-diagnostic"), diagnostic);
        assert.equal(JSON.parse(await fs.readFile(capture)).attempts, 1, "Transport failures never replay the upload");
        const prefix = "stream image upload: upstream ";
        const records = (await fs.readFile(errorLog, "utf8"))
          .split(/\r?\n/)
          .filter((line) => line.includes(prefix))
          .map((line) => JSON.parse(line.slice(line.indexOf(prefix) + prefix.length)));
        assert.equal(records.length, 1, "Each upstream response is logged once");
        assert.equal(records[0].transport, value.errno || 0);
        assert.equal(records[0].upstream, value.status ?? 200);
        assert.equal(records[0].error, value.error || "");
        assert.equal(records[0].response, (value.body || "").slice(0, 65536));
        if (value.errno) {
          assert.match(result.text, new RegExp(`cURL ${value.errno}`));
          if (value.error) assert.ok(result.text.includes(value.error));
          if (value.body) assert.ok(result.text.includes(value.body.slice(0, 65536)));
          if (value.errno === 23) assert.match(result.text, /truncated/);
        } else if (value.body) assert.equal(result.text, value.body, "The provider body is preserved verbatim as plain text");
        else assert.match(result.text, /empty response/);
      }
    });
    await t.test("the provider explicit flag controls public details and cannot be overridden by clients", async () => {
      await reset({ status: 412, body: "Invalid uploader." });
      const explicit = await upload(png, "image/png", "image.png", {}, { explicit: "false" });
      assert.equal(explicit.response.status, 412);
      assert.equal(explicit.text, "Invalid uploader.", "Client fields cannot disable the operator's provider setting");
      for (const [value, status] of [
        [{ status: 412, body: "Invalid uploader. private-provider-detail" }, 412],
        [
          {
            status: 500,
            body: /* HTML */ `
              <html>
                private-provider-detail
              </html>
            `
          },
          500
        ],
        [{ status: 200, body: "Invalid reply: private-provider-detail" }, 502],
        [{ errno: 56, status: 0, error: "Private transport detail", body: "Partial private-provider-detail" }, 502],
        [{ errno: 28, status: 0, error: "Private timeout detail", body: "Partial private-provider-detail" }, 504]
      ]) {
        await reset({ ...value, privateProvider: true });
        const result = await upload(png, "image/png", "image.png", {}, { explicit: "true" });
        assert.equal(result.response.status, status);
        assert.equal(result.text, "Test host upload failed.");
        assert.equal(result.response.headers.get("x-upload-diagnostic"), null);
        assert.ok((await fs.readFile(errorLog, "utf8")).includes("private-provider-detail"), "Full responses remain available in server logs");
        assert.equal(JSON.parse(await fs.readFile(capture)).attempts, 1);
      }
      await reset({ privateProvider: true, body: successBody });
      const success = await upload(png);
      assert.equal(success.response.status, 200);
      assert.equal(success.text, HOSTED_URL, "The explicit flag does not change successful uploads");
    });
    await t.test("per-client limiter ignores forwarded IPs, expires, and fails closed on corruption", async () => {
      await reset();
      for (let attempt = 0; attempt < 10; attempt++)
        assert.equal(
          (
            await upload(png, "image/png", "image.png", {
              headers: { "X-Forwarded-For": `192.0.2.${attempt}` }
            })
          ).response.status,
          200
        );
      const limited = await upload(png);
      assert.equal(limited.response.status, 429);
      assert.equal(limited.response.headers.get("x-upload-diagnostic"), null, "Local rate limiting is distinct from a provider rejection");
      assert.ok(Number(limited.response.headers.get("retry-after")) > 0);
      await fs.writeFile(path.join(env.STREAM_UPLOAD_RATE_DIR, "clients.json"), JSON.stringify({ expired: { until: 1, count: 10 } }));
      assert.equal((await upload(png)).response.status, 200);
      await fs.writeFile(path.join(env.STREAM_UPLOAD_RATE_DIR, "clients.json"), "corrupted");
      assert.equal((await upload(png)).response.status, 503);
    });
    await t.test("concurrent processes share one atomic rate limit", async () => {
      await reset();
      const endpoint = JSON.stringify(path.join(root, "upload_image.php").replaceAll("\\", "/"));
      const code = `require ${endpoint}; echo image_upload_rate_limit('parallel-client');`;
      const results = await Promise.all(
        Array.from(
          { length: 20 },
          () =>
            new Promise((resolve, reject) => {
              const child = spawn(php, ["-d", "xdebug.mode=off", "-r", code], { env });
              let output = "";
              child.stdout.on("data", (data) => {
                output += data;
              });
              child.on("error", reject);
              child.on("exit", (code) => (code === 0 ? resolve(Number(output)) : reject(new Error(`PHP exited ${code}`))));
            })
        )
      );
      assert.equal(results.filter((value) => value === 0).length, 10);
      assert.equal(results.filter((value) => value > 0).length, 10);
    });
  } finally {
    server.kill();
    if (server.exitCode === null) await new Promise((resolve) => server.once("exit", resolve));
    await fs.rm(temp, { recursive: true, force: true });
  }
});
