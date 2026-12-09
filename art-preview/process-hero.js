'use strict';
/**
 * 处理单张英雄立绘：裁剪水印 → 400×500 PNG + WebP → 卡面预览截图。
 * 用法: node process-hero.js <src绝对路径> <输出名> <英雄名> <费用> <羁绊>
 * 例:   node process-hero.js D:/x.png hero-01-qingshan 青衫剑卒 1 "人族·剑修"
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9290);
const [src, outName, heroName, cost, trait] = process.argv.slice(2);
if (!src || !outName) {
  console.error('缺少参数：src / outName');
  process.exit(1);
}

const ART_DIR = 'D:/自走棋策略游戏/art-preview';
const OUT_DIR = path.join(ART_DIR, 'out');
const SHOT_DIR = path.join(ART_DIR, 'shots');
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SHOT_DIR, { recursive: true });

const url = 'file:///D:/%E8%87%AA%E8%B5%B0%E6%A3%8B%E7%AD%96%E7%95%A5%E6%B8%B8%E6%88%8F/art-preview/cover.html'
  + `?src=${encodeURIComponent('file:///' + src.replace(/\\/g, '/'))}`
  + `&name=${encodeURIComponent(heroName || '')}`
  + `&cost=${encodeURIComponent(cost || '')}`
  + `&trait=${encodeURIComponent(trait || '')}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const browser = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=D:/tmp/edge-hero-${outName}`,
    '--window-size=760,470',
    url,
  ], { stdio: 'ignore' });

  let ws;
  try {
    let target;
    for (let i = 0; i < 50; i += 1) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
        target = list.find((t) => t.type === 'page' && /cover\.html/.test(decodeURI(t.url)));
        if (target) break;
      } catch (_) { /* wait */ }
      await sleep(300);
    }
    if (!target) throw new Error('未找到预览页');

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
    const evaluate = async (expression) => {
      const r = await rpc('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    };

    await rpc('Runtime.enable');
    let ready = false;
    for (let i = 0; i < 50; i += 1) {
      const st = await evaluate(`({ ready: document.body.dataset.ready || '', err: document.body.dataset.error || '' })`);
      if (st.err) throw new Error('图片加载失败: ' + src);
      if (st.ready === '1') { ready = true; break; }
      await sleep(300);
    }
    if (!ready) throw new Error('预览页未就绪');

    const png = await evaluate('window.__cut || ""');
    const webp = await evaluate('window.__webp || ""');
    const pngPath = path.join(OUT_DIR, `${outName}.png`);
    const webpPath = path.join(OUT_DIR, `${outName}.webp`);
    fs.writeFileSync(pngPath, Buffer.from(png.split(',')[1], 'base64'));
    fs.writeFileSync(webpPath, Buffer.from(webp.split(',')[1], 'base64'));

    await sleep(350);
    const shot = await rpc('Page.captureScreenshot', { format: 'png' });
    const shotPath = path.join(SHOT_DIR, `${outName}-card.png`);
    fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));

    console.log(JSON.stringify({
      name: heroName,
      png: `${Math.round(fs.statSync(pngPath).size / 1024)}KB`,
      webp: `${Math.round(fs.statSync(webpPath).size / 1024)}KB`,
      pngPath,
      webpPath,
      shotPath,
    }));
  } finally {
    try { ws && ws.close(); } catch (_) { /* ignore */ }
    browser.kill();
  }
}

main().catch((err) => { console.error('失败:', err.message); process.exit(1); });
