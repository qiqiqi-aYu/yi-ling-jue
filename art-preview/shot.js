'use strict';
/**
 * 通用本地页面截图：node shot.js <fileUrl> <outPng> <width> <height> <matchWord>
 */
const { spawn } = require('child_process');
const fs = require('fs');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const [url, outPng, w, h, matchWord] = process.argv.slice(2);
const PORT = Number(process.env.CDP_PORT || 9380);
const W = Number(w || 1180);
const H = Number(h || 700);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const browser = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=D:/tmp/edge-shot-${PORT}`,
    `--window-size=${W},${H}`,
    url,
  ], { stdio: 'ignore' });

  let ws;
  try {
    let target;
    for (let i = 0; i < 50; i += 1) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
        target = list.find((t) => t.type === 'page' && (!matchWord || decodeURI(t.url).includes(matchWord)));
        if (target) break;
      } catch (_) { /* wait */ }
      await sleep(300);
    }
    if (!target) throw new Error('未找到页面');

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    };
    const rpc = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

    await rpc('Runtime.enable');
    await sleep(2500);                       // 等本地图片全部解码
    const shot = await rpc('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.writeFileSync(outPng, Buffer.from(shot.data, 'base64'));
    console.log('截图:', outPng, Math.round(fs.statSync(outPng).size / 1024) + 'KB');
  } finally {
    try { ws && ws.close(); } catch (_) { /* ignore */ }
    browser.kill();
  }
}

main().catch((err) => { console.error('失败:', err.message); process.exit(1); });
