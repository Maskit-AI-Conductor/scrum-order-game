import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.goto(`file:///Users/baehoyeon/Documents/scrum-order-game/index.html`);
await page.waitForTimeout(1000);
await page.click('.btn-start');
await page.waitForTimeout(7000);

// 10초마다 공 위치+속도 기록. 60초 관찰.
const snapshots = [];
for (let t = 0; t < 12; t++) {
  await page.waitForTimeout(5000);
  const snap = await page.evaluate(() => {
    return balls.map(b => ({
      name: b.name, x: Math.round(b.x), y: Math.round(b.y),
      vx: +b.vx.toFixed(2), vy: +b.vy.toFixed(2),
      finished: b.finished, fc
    }));
  });
  snapshots.push(snap);
}

console.log('=== 5초 간격 공 위치 추적 ===\n');
const names = snapshots[0].map(b => b.name);
for (const name of names) {
  console.log(`${name}:`);
  let prevY = 0;
  for (let i = 0; i < snapshots.length; i++) {
    const b = snapshots[i].find(x => x.name === name);
    const dy = b.y - prevY;
    const stuck = i > 0 && dy < 10 ? ' ⚠️STUCK' : '';
    console.log(`  ${(i+1)*5}s: y=${b.y} (${dy>0?'+':''}${dy}) vx=${b.vx} vy=${b.vy}${b.finished?' ✓DONE':''}${stuck}`);
    prevY = b.y;
  }
  console.log();
}

// 최종 상태
const final = snapshots[snapshots.length - 1];
const done = final.filter(b => b.finished).length;
console.log(`결과: ${done}/${final.length}명 도착`);
for (const b of final) {
  console.log(`  ${b.name}: ${b.finished?'도착':'y='+b.y}`);
}

await browser.close();
