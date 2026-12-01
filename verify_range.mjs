import { chromium } from 'playwright';

const b = await chromium.launch();
const p = await b.newPage();
const errs = [];
p.on('pageerror', e => errs.push(e.message));

await p.goto('http://localhost:3000/');
await p.waitForTimeout(800);

// Если бэкенд недоступен — логинимся через demo-режим (если есть кнопка), иначе имитируем сессию
const hasDemo = await p.locator('button:has-text("demo"), button:has-text("Demo"), a:has-text("demo")').count();
console.log('DEMO BUTTON:', hasDemo);
if (!hasDemo) {
  // Имитация авторизованной сессии для проверки UI
  await p.evaluate(() => {
    localStorage.setItem('svdrivers_token', 'demo-token');
    localStorage.setItem('svdrivers_user', JSON.stringify({ id: '1', email: 'admin@taxi.ru', username: 'Admin', role: 'admin' }));
  });
  await p.reload();
  await p.waitForTimeout(800);
} else {
  await p.locator('button:has-text("demo"), button:has-text("Demo"), a:has-text("demo")').first().click();
  await p.waitForTimeout(1500);
}
console.log('URL AFTER LOGIN ATTEMPT:', p.url());
const bodyText = await p.locator('body').innerText();
console.log('BODY SNIPPET:', bodyText.slice(0, 300).replace(/\n/g, ' | '));

// перейти на Dashboard
await p.locator('text=Dashboard').first().click();
await p.waitForTimeout(800);

const before = await p.locator('text=Общая выплата').locator('xpath=../p[2]').textContent().catch(() => null);
console.log('PAYOUT BEFORE:', before);

// Найти календарь: кликаем по дням внутри grid-cols-7
const dayBtns = p.locator('button.h-8.w-8');
const count = await dayBtns.count();
console.log('CALENDAR DAY BUTTONS:', count);

// Клик 1 — дата начала (например, 5-е число)
async function clickDay(d) {
  const btn = p.locator(`div.grid.grid-cols-7 button`, { hasText: new RegExp(`^${d}$`) }).first();
  await btn.click();
  await p.waitForTimeout(300);
}
await clickDay(5);
const fieldAfterStart = await p.locator('div.min-h-\\[38px\\]').first().textContent();
console.log('FIELD AFTER START CLICK:', JSON.stringify(fieldAfterStart));

// Клик 2 — дата конца (например, 12-е)
await clickDay(12);
const fieldAfterEnd = await p.locator('div.min-h-\\[38px\\]').first().textContent();
console.log('FIELD AFTER END CLICK:', JSON.stringify(fieldAfterEnd));

// Подсветка диапазона: посчитать кнопки с классом bg-amber-100 (середина) и bg-amber-500 (границы)
const mid = await p.locator('button.bg-amber-100').count();
const edges = await p.locator('button.bg-amber-500').count();
console.log('HIGHLIGHTED MIDDLE DAYS:', mid, 'EDGE DAYS:', edges);

const after = await p.locator('text=Общая выплата').locator('xpath=../p[2]').textContent().catch(() => null);
console.log('PAYOUT AFTER RANGE:', after);

// Сброс
const reset = p.locator('button:has-text("Сбросить")');
if (await reset.count()) { await reset.first().click(); await p.waitForTimeout(400); }
const afterReset = await p.locator('text=Общая выплата').locator('xpath=../p[2]').textContent().catch(() => null);
console.log('PAYOUT AFTER RESET:', afterReset);

await p.screenshot({ path: 'verify_dashboard_range.png', fullPage: true });
console.log('PAGE ERRORS:', errs.length ? errs : 'none');
await b.close();
