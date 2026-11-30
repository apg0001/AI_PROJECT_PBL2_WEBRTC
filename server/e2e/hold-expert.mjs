// 전문가 화면을 열어 두고 상태 변화를 기록한다 (실기기 장애 시험 T5, 품질 수집용)
// 현장 폰이 field.html?room=<room> 을 열면 연결되고, 그 뒤 일어나는 끊김·복구를 시각과 함께 찍는다.
// 실행: node e2e/hold-expert.mjs <baseUrl> <room> <분> <outDir>
//   예: node e2e/hold-expert.mjs http://localhost:3000 w3t5 15 ../experiments/2026-11-17_T5-wifi-lte
// 끝나면(또는 Ctrl+C) outDir에 events.json(연결 기록 전체), stats.csv(1초 품질), status.log, expert-end.png를 저장한다.
import puppeteer from 'puppeteer-core';
import { writeFile, mkdir } from 'node:fs/promises';

const [base = 'http://localhost:3000', room = 'test', minutesArg = '10', outDir = '.'] = process.argv.slice(2);
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
await mkdir(outDir, { recursive: true });

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, handleSIGINT: false, handleSIGTERM: false, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1100, height: 1400 });
const lines = [];
const say = (t) => {
  const line = `${new Date().toISOString()} ${t}`;
  lines.push(line);
  console.log(line);
};
// 화면 상태 문구와 상태 전이·복구 로그를 그대로 받아 적는다
await page.exposeFunction('__note', say);
page.on('pageerror', (err) => say(`페이지 오류: ${err.message}`));
await page.goto(`${base}/expert.html?room=${encodeURIComponent(room)}${process.env.EXTRA ?? ''}`);
await page.evaluate(() => {
  const st = document.getElementById('status');
  new MutationObserver(() => window.__note(`상태: ${st.textContent}`)).observe(st, { childList: true, characterData: true, subtree: true });
  const log = document.getElementById('log');
  new MutationObserver((ms) => {
    for (const m of ms)
      for (const n of m.addedNodes) {
        const t = n.textContent;
        if (/connectionState|복구|ICE 재시작|재접속|다시 입장|다시 들어옴|서버와 끊김|서버 연결|peer|입장|경로|상대가/.test(t)) window.__note(`기록: ${t}`);
      }
  }).observe(log, { childList: true });
});
say(`전문가 입장: ${room}. 폰에서 field.html?room=${room} 을 여세요. ${minutesArg}분 동안 기록합니다`);

let done = false;
async function finish() {
  if (done) return;
  done = true;
  try {
    // 화면의 '기록 저장'(JSON)이 만드는 내용을 그대로 꺼낸다
    const events = await page.evaluate(async () => {
      const blobs = [];
      const origCreate = URL.createObjectURL;
      const origClick = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = (b) => (blobs.push(b), 'blob:x');
      HTMLAnchorElement.prototype.click = function () {};
      document.getElementById('export').click();
      URL.createObjectURL = origCreate;
      HTMLAnchorElement.prototype.click = origClick;
      return blobs[0] ? await blobs[0].text() : '{}';
    });
    const out = await page.evaluate(() => ({ csv: window.pbl.stats.toCsv(), recovery: window.pbl.recovery?.list ?? [] }));
    await writeFile(`${outDir}/events.json`, events);
    await writeFile(`${outDir}/stats.csv`, out.csv);
    await writeFile(`${outDir}/status.log`, lines.join('\n') + '\n');
    await page.screenshot({ path: `${outDir}/expert-end.png`, fullPage: true });
    say(`저장: ${outDir} (복구 ${out.recovery.length}회: ${out.recovery.map((r) => `${(r.recoveryMs / 1000).toFixed(1)}초 ${r.how}`).join(', ') || '-'})`);
  } catch (err) {
    console.error('저장 실패', err);
  }
  await browser.close();
  process.exit(0);
}
process.on('SIGINT', finish);
process.on('SIGTERM', finish);
setTimeout(finish, Number(minutesArg) * 60_000);
