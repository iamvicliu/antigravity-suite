'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const mobileRemote = require('../mobile-remote');

function makeSequentialPayload(sizeBytes) {
  const buf = Buffer.allocUnsafe(sizeBytes);
  for (let i = 0; i < sizeBytes; i++) {
    buf[i] = i & 0xff;
  }
  return buf;
}

function sendHttpRequest(port, reqPath, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method: options.method || 'GET',
        headers: options.headers || {}
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks)
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('readSafeTextFilePreview: 超过 512KB 的音视频文件识别为媒体而非超大文本拦截', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-media-preview-'));
  try {
    const overTextLimit = 600 * 1024;
    const mp4Path = path.join(tmpDir, 'sample-clip.mp4');
    const movPath = path.join(tmpDir, 'sample-clip.mov');
    const webmPath = path.join(tmpDir, 'sample-clip.webm');
    const mp3Path = path.join(tmpDir, 'sample-tone.mp3');
    const m4aPath = path.join(tmpDir, 'sample-tone.m4a');
    const wavPath = path.join(tmpDir, 'sample-tone.wav');
    const largeTxtPath = path.join(tmpDir, 'large-text.txt');

    const dummyMedia = Buffer.alloc(overTextLimit, 0);
    fs.writeFileSync(mp4Path, dummyMedia);
    fs.writeFileSync(movPath, dummyMedia);
    fs.writeFileSync(webmPath, dummyMedia);
    fs.writeFileSync(mp3Path, dummyMedia);
    fs.writeFileSync(m4aPath, dummyMedia);
    fs.writeFileSync(wavPath, dummyMedia);
    fs.writeFileSync(largeTxtPath, 'a'.repeat(overTextLimit), 'utf8');

    for (const [vp, expectedMime] of [
      [mp4Path, 'video/mp4'],
      [movPath, 'video/quicktime'],
      [webmPath, 'video/webm']
    ]) {
      const res = mobileRemote.readSafeTextFilePreview(vp, { allowedRoots: [tmpDir] });
      assert.equal(res.ok, true);
      assert.equal(res.isVideo, true);
      assert.equal(res.isAudio, false);
      assert.equal(res.isImage, false);
      assert.equal(res.isTooLargeForText, undefined);
      assert.equal(res.contentType, expectedMime);
    }

    for (const [ap, expectedMime] of [
      [mp3Path, 'audio/mpeg'],
      [m4aPath, 'audio/mp4'],
      [wavPath, 'audio/wav']
    ]) {
      const res = mobileRemote.readSafeTextFilePreview(ap, { allowedRoots: [tmpDir] });
      assert.equal(res.ok, true);
      assert.equal(res.isAudio, true);
      assert.equal(res.isVideo, false);
      assert.equal(res.isImage, false);
      assert.equal(res.isTooLargeForText, undefined);
      assert.equal(res.contentType, expectedMime);
    }

    const txtRes = mobileRemote.readSafeTextFilePreview(largeTxtPath, { allowedRoots: [tmpDir] });
    assert.equal(txtRes.ok, true);
    assert.equal(txtRes.isTooLargeForText, true);
    assert.equal(txtRes.isVideo, false);
    assert.equal(txtRes.isAudio, false);

    const cappedMedia = mobileRemote.resolveSafeLocalMediaPath(mp4Path, {
      allowedRoots: [tmpDir],
      maxBytes: 1024
    });
    assert.equal(cappedMedia.ok, false);
    assert.equal(cappedMedia.status, 413);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('/api/media: 支持 HEAD、全量 200、单范围 Range 206、416 越界、多范围回退、?download=1 与 media-src CSP', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-media-range-'));
  const demoToken = 'demo-media-token-0123456789abcdef';
  let srv = null;

  try {
    const sampleBuf = makeSequentialPayload(256);
    const mp4Path = path.join(tmpDir, 'sample-clip.mp4');
    const emptyMp4Path = path.join(tmpDir, 'empty.mp4');
    fs.writeFileSync(mp4Path, sampleBuf);
    fs.writeFileSync(emptyMp4Path, Buffer.alloc(0));

    const handler = mobileRemote.createRemoteHttpHandler(
      { port: 0, token: demoToken, hostName: 'demo-host' },
      { allowPrivateOnly: true, mediaOptions: { allowedRoots: [tmpDir] } }
    );
    srv = http.createServer(handler);
    let port = 0;
    await new Promise((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        port = srv.address().port;
        resolve();
      });
    });

    const authHeaders = { Cookie: `ag_remote_token=${demoToken}` };
    const mediaUrl = `/api/media?path=${encodeURIComponent(mp4Path)}`;
    const emptyUrl = `/api/media?path=${encodeURIComponent(emptyMp4Path)}`;

    // 1. 首页 CSP 放行 media-src
    const rootRes = await sendHttpRequest(port, '/', { headers: authHeaders });
    assert.equal(rootRes.status, 200);
    assert.match(String(rootRes.headers['content-security-policy'] || ''), /media-src 'self' data: blob: http: https:/);

    // 2. HEAD 请求
    const headRes = await sendHttpRequest(port, mediaUrl, { method: 'HEAD', headers: authHeaders });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers['accept-ranges'], 'bytes');
    assert.equal(headRes.headers['content-type'], 'video/mp4');
    assert.equal(headRes.headers['content-length'], String(sampleBuf.length));
    assert.equal(headRes.body.length, 0);

    // 3. 无 Range 全量 200
    const fullRes = await sendHttpRequest(port, mediaUrl, { headers: authHeaders });
    assert.equal(fullRes.status, 200);
    assert.equal(fullRes.headers['accept-ranges'], 'bytes');
    assert.equal(fullRes.headers['content-length'], String(sampleBuf.length));
    assert.match(String(fullRes.headers['content-disposition'] || ''), /^inline;/);
    assert.deepEqual(fullRes.body, sampleBuf);

    // 4. bytes=0-1 -> 206
    const r1 = await sendHttpRequest(port, mediaUrl, {
      headers: { ...authHeaders, Range: 'bytes=0-1' }
    });
    assert.equal(r1.status, 206);
    assert.equal(r1.headers['accept-ranges'], 'bytes');
    assert.equal(r1.headers['content-range'], `bytes 0-1/${sampleBuf.length}`);
    assert.equal(r1.headers['content-length'], '2');
    assert.deepEqual(r1.body, sampleBuf.subarray(0, 2));

    // 5. bytes=10- -> 206 至末尾
    const r2 = await sendHttpRequest(port, mediaUrl, {
      headers: { ...authHeaders, Range: 'bytes=10-' }
    });
    assert.equal(r2.status, 206);
    assert.equal(r2.headers['content-range'], `bytes 10-${sampleBuf.length - 1}/${sampleBuf.length}`);
    assert.equal(r2.headers['content-length'], String(sampleBuf.length - 10));
    assert.deepEqual(r2.body, sampleBuf.subarray(10));

    // 6. bytes=-4 -> 206 末尾 4 字节
    const r3 = await sendHttpRequest(port, mediaUrl, {
      headers: { ...authHeaders, Range: 'bytes=-4' }
    });
    assert.equal(r3.status, 206);
    assert.equal(r3.headers['content-range'], `bytes ${sampleBuf.length - 4}-${sampleBuf.length - 1}/${sampleBuf.length}`);
    assert.equal(r3.headers['content-length'], '4');
    assert.deepEqual(r3.body, sampleBuf.subarray(sampleBuf.length - 4));

    // 7. 越界 Range -> 416
    const badRange = await sendHttpRequest(port, mediaUrl, {
      headers: { ...authHeaders, Range: 'bytes=999999-' }
    });
    assert.equal(badRange.status, 416);
    assert.equal(badRange.headers['content-range'], `bytes */${sampleBuf.length}`);
    assert.equal(badRange.headers['accept-ranges'], 'bytes');

    // 8. 空文件带 Range -> 416；无 Range -> 200 空体
    const emptyBadRange = await sendHttpRequest(port, emptyUrl, {
      headers: { ...authHeaders, Range: 'bytes=0-0' }
    });
    assert.equal(emptyBadRange.status, 416);
    assert.equal(emptyBadRange.headers['content-range'], 'bytes */0');

    const emptyOk = await sendHttpRequest(port, emptyUrl, { headers: authHeaders });
    assert.equal(emptyOk.status, 200);
    assert.equal(emptyOk.headers['content-length'], '0');
    assert.equal(emptyOk.body.length, 0);

    // 9. 多范围安全回退 200
    const multiRange = await sendHttpRequest(port, mediaUrl, {
      headers: { ...authHeaders, Range: 'bytes=0-1, 2-3' }
    });
    assert.equal(multiRange.status, 200);
    assert.deepEqual(multiRange.body, sampleBuf);

    // 10. ?download=1 强制 attachment
    const dlRes = await sendHttpRequest(port, `${mediaUrl}&download=1`, { headers: authHeaders });
    assert.equal(dlRes.status, 200);
    assert.match(String(dlRes.headers['content-disposition'] || ''), /^attachment;/);
    assert.deepEqual(dlRes.body, sampleBuf);
  } finally {
    try { if (srv) srv.closeAllConnections?.(); } catch {}
    try { if (srv) await new Promise((resolve) => srv.close(() => resolve())); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('buildMobileAppHtml: 包含音视频预览播放器、playsinline、防后台串音清理与下载按钮', () => {
  const html = mobileRemote.buildMobileAppHtml();
  assert.match(html, /fv-preview-video/);
  assert.match(html, /fv-preview-audio/);
  assert.match(html, /playsinline/);
  assert.match(html, /stopFvActiveMediaPlayback/);
  assert.match(html, /fv-media-download-btn/);
});
