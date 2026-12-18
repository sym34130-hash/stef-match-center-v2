import {loginPilot} from "./pilot-helpers";
import { expect, test } from "@playwright/test";
import { rawWorkbook, serial } from "./fixtures/pilot-workbook.mjs";

test.use({ reducedMotion: "reduce" });

const sizes = [[1366,768],[1440,900],[1536,864],[1600,900],[1920,1080],[2560,1440],
  [1366,650],[1536,720],[1920,800],[1920,900],[1024,768],[1180,640],[2560,800],
  [1536,1024],[820,1180],[768,1024],[390,844],[360,800],[320,740]];

test("Lot 2 : score, KPI et navigation accessibles sur les 19 résolutions", async ({ page, request }, info) => {
  test.setTimeout(180_000);
  await loginPilot(page, request, 'P04');
  await page.getByRole('button', {name:'02 Feuille de match',exact:true}).click();
  const measurements = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const mode of ["normal", "celebration"]) {
      if (mode === "celebration") await page.getByRole("button", { name: "Mode célébration", exact: true }).click();
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const geometry = await page.locator(".match-ceremony.is-active").evaluate(root => {
        const stage = root.querySelector<HTMLElement>(".match-result-stage")!;
        const board = root.querySelector<HTMLElement>(".match-scoreboard")!;
        const kpis = root.querySelector<HTMLElement>(".match-indicators-area")!;
        const s = stage.getBoundingClientRect(), b = board.getBoundingClientRect(), k = kpis.getBoundingClientRect();
        const viewport = root.querySelector(".match-indicators-viewport")!.getBoundingClientRect();
        const cardVerticalOverflow = Math.max(0, ...[...root.querySelectorAll("[data-featured] .match-indicator-card")].map(card => {
          const r = card.getBoundingClientRect();
          return Math.max(viewport.top - r.top, r.bottom - viewport.bottom);
        }));
        // scrollHeight includes the decorative ::before sheen (inset -34px).
        // Measure the functional boxes and text rather than that masked ornament.
        const boardOverflow = Math.max(0,...[...board.children].map(element=>element.getBoundingClientRect().bottom-b.bottom));
        const bubbleTextClipping = Math.max(0,...[...board.querySelectorAll('.match-score-bubble')].flatMap(bubble=>{
          const box=bubble.getBoundingClientRect();return [...bubble.querySelectorAll('span,strong,p')].map(element=>{
            const range=document.createRange();range.selectNodeContents(element);
            return Math.max(0,...[...range.getClientRects()].map(rect=>Math.max(box.top-rect.top,rect.bottom-box.bottom)));
          });
        }));
        return { stageHeight: s.height, boardHeight: b.height, boardOverflow, bubbleTextClipping,
          decorativeScrollOverflow: board.scrollHeight-board.clientHeight,
          collision: Math.min(b.right, k.right) > Math.max(b.left, k.left)
            ? Math.max(0, Math.min(b.bottom, k.bottom) - Math.max(b.top, k.top)) : 0,
          stageOverflow: b.bottom - s.bottom,
          pageOverflow: document.documentElement.scrollWidth - innerWidth,
          kpiClipping: kpis.scrollHeight - kpis.clientHeight,
          cardVerticalOverflow,
          bubbles: board.querySelectorAll(".match-score-bubble").length };
      });
      measurements.push({ width, height, mode, ...geometry });
      expect.soft(geometry.pageOverflow, `${width}x${height} ${mode} page`).toBeLessThanOrEqual(1);
      expect.soft(geometry.boardOverflow, `${width}x${height} ${mode} scoreboard clipping`).toBeLessThanOrEqual(1);
      expect.soft(geometry.collision, `${width}x${height} ${mode} score / KPI`).toBeLessThanOrEqual(1);
      expect.soft(geometry.stageOverflow, `${width}x${height} ${mode} score / parent`).toBeLessThanOrEqual(1);
      expect.soft(geometry.kpiClipping, `${width}x${height} ${mode} carrousel KPI coupé`).toBeLessThanOrEqual(1);
      expect.soft(geometry.cardVerticalOverflow, `${width}x${height} ${mode} carte KPI coupée`).toBeLessThanOrEqual(1);
      expect.soft(geometry.bubbleTextClipping, `${width}x${height} ${mode} texte KPI`).toBeLessThanOrEqual(1);
      expect(geometry.bubbles).toBe(4);
      await expect(page.getByRole("button", { name: "Section suivante", exact: true })).toBeVisible();
      const next = page.getByRole("button", { name: "Indicateurs suivants", exact: true });
      if (await next.isEnabled()) {
        await next.click();
        await page.getByRole("button", { name: "Indicateurs précédents", exact: true }).click();
      }
      const edit = page.getByRole("button", { name: "Modifier les chiffres", exact: true });
      await edit.scrollIntoViewIfNeeded();
      const editBox = await edit.boundingBox();
      expect(editBox!.y).toBeGreaterThanOrEqual(0);
      expect(editBox!.y + editBox!.height).toBeLessThanOrEqual(height + 1);
      if (width === 1366 && height === 650 && mode === "celebration") {
        await page.screenshot({ path: info.outputPath("1366x650-celebration-kpi-reachable.png") });
      }
      await page.locator(".match-slide-viewport").evaluate(element => { element.scrollTop = 0; });
      if ([[1366,650],[1536,864],[1180,640],[390,844]].some(([w,h]) => w === width && h === height)) {
        await page.screenshot({ path: info.outputPath(`${width}x${height}-${mode}-score.png`), fullPage: mode === "normal" });
      }
      if (mode === "celebration") await page.getByRole("button", { name: "Sortir du mode Célébration", exact: true }).click();
    }
  }
  await info.attach("mesures-score.json", { body: JSON.stringify(measurements, null, 2), contentType: "application/json" });
  console.log(JSON.stringify(measurements));
});

test("Lot 2 : camemberts lisibles, notamment 1180x640, sans élargir la tolérance", async ({ page, request }, info) => {
  test.setTimeout(180_000);
  await loginPilot(page, request, 'P04');
  await page.getByRole('button', {name:'02 Feuille de match',exact:true}).click();
  const nav = page.getByRole("navigation", { name: "Navigation de la feuille de match" });
  const measurements = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const mode of ["normal", "celebration"]) {
      await nav.getByRole("button", { name: "Aller à Coup de sifflet final", exact: true }).click();
      if (mode === "celebration") await page.getByRole("button", { name: "Mode célébration", exact: true }).click();
      await nav.getByRole("button", { name: "Aller à Statistiques du match", exact: true }).click();
      for (const label of ["% duels gagnés", "% tirs cadrés"]) {
        await page.getByRole("tab", { name: `Afficher ${label}`, exact: true }).click();
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const geometry = await page.locator(".operational-chart-slide.is-active").evaluate(root => {
          const pie = root.querySelector(".loading-quality-pie");
          if (!pie) return null;
          const container = root.firstElementChild as HTMLElement;
          let card = container.getBoundingClientRect();
          if (pie.getBoundingClientRect().bottom > card.bottom + 2 && container.scrollHeight > container.clientHeight) {
            container.scrollTop += pie.getBoundingClientRect().bottom - card.bottom + 2;
            card = container.getBoundingClientRect();
          }
          const r = pie.getBoundingClientRect();
          return { left: r.left - card.left, right: r.right - card.right, top: r.top - card.top, bottom: r.bottom - card.bottom,
            pageOverflow: document.documentElement.scrollWidth - innerWidth };
        });
        if (!geometry) continue;
        measurements.push({ width, height, mode, label, ...geometry });
        expect.soft(geometry.left, `${width}x${height} ${mode} ${label} gauche`).toBeGreaterThanOrEqual(-2);
        expect.soft(geometry.right, `${width}x${height} ${mode} ${label} droite`).toBeLessThanOrEqual(2);
        expect.soft(geometry.top, `${width}x${height} ${mode} ${label} haut`).toBeGreaterThanOrEqual(-2);
        expect.soft(geometry.bottom, `${width}x${height} ${mode} ${label} bas`).toBeLessThanOrEqual(2);
        expect.soft(geometry.pageOverflow).toBeLessThanOrEqual(1);
        if (width === 1180) await page.screenshot({ path: info.outputPath(`${mode}-${label.replaceAll("% ", "").replaceAll(" ", "-")}.png`) });
      }
      if (mode === "celebration") await page.getByRole("button", { name: "Sortir du mode Célébration", exact: true }).click();
    }
  }
  await info.attach("mesures-camemberts.json", { body: JSON.stringify(measurements, null, 2), contentType: "application/json" });
});

test("Lecture opérationnelle : les quatre cartes affichent leur contenu sans le comprimer", async ({ page, request }) => {
  test.setTimeout(180_000);
  await loginPilot(page, request, "P04");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("02 Feuille de match").click();
  await page.evaluate(() => document.fonts.ready);
  const card = page.locator(".operational-chart-slide.is-active > :first-child");
  for (const mode of ["normal", "celebration"]) {
    if (mode === "celebration") {
      await button("Aller à Coup de sifflet final").click();
      await button("Mode célébration").click();
    }
    await button("Aller à Statistiques du match").click();
    for (const [width, height] of [...sizes, [1440, 768]]) {
      await page.setViewportSize({ width, height });
      for (const label of ["% déchargements dans le délai", "% duels gagnés", "% tirs cadrés", "Diagnostic opérationnel"]) {
        const tab = page.getByRole("tab", { name: "Afficher " + label, exact: true });
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const result = await card.evaluate(panel => {
          const overflow = (el: Element) => el.scrollHeight - el.clientHeight;
          const viewport = panel.closest(".operational-charts-carousel-viewport")!;
          const grid = panel.closest(".match-stat-grid")!;
          const bounds = viewport.getBoundingClientRect();
          const rect = panel.getBoundingClientRect();
          const bars = [...panel.querySelectorAll(".reception-hour-bar-volume")];
          return {
            clipped: overflow(panel) > 1 || overflow(viewport) > 1
              || [...panel.querySelectorAll(".performance-chart-viewport")].some(plot => overflow(plot) > 1),
            tooWide: rect.left < bounds.left - 1 || rect.right > bounds.right + 1
              || grid.scrollWidth > grid.clientWidth + 1 || panel.scrollWidth > panel.clientWidth + 1
              || document.documentElement.scrollWidth > innerWidth + 1,
            volumes: bars.length,
            readable: bars.every(el => {
              const volume = el.getBoundingClientRect();
              const parent = el.parentElement!;
              return parent.querySelector(".reception-hour-bar")!.getBoundingClientRect().bottom <= volume.top
                && volume.bottom <= parent.querySelector(".reception-hour-label")!.getBoundingClientRect().top;
            }),
          };
        });
        const context = width + "×" + height + " " + mode + " " + label;
        expect.soft(result.clipped, context).toBe(false);
        expect.soft(result.tooWide, context).toBe(false);
        if (label === "% duels gagnés") {
          expect.soft(result.volumes, context).toBeGreaterThan(0);
          expect.soft(result.readable, context).toBe(true);
        }
      }
      if (width === 390 || (width === 1440 && height === 768)) {
        await card.locator(".diagnostic-priority-action").click();
        const detail = page.locator("dialog.operational-zonage-dialog");
        await expect(detail).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(detail).toBeHidden();
        const details = card.locator(".diagnostic-more");
        await details.locator(":scope > summary").click();
        await expect(details.locator(".diagnostic-ranking")).toBeVisible();
        await details.locator(":scope > summary").click();
      }
    }
  }
});

test("Célébration : la barre de défilement verticale ne décale pas les graphiques", async ({ playwright, baseURL, request }) => {
  // Headless Chromium normally hides classic scrollbars, even when a panel overflows.
  const browser = await playwright.chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 1440, height: 768 }, reducedMotion: "reduce" });
    await loginPilot(page, request, "P04");
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("02 Feuille de match").click();
    await button("Mode célébration").click();
    await button("Aller à Statistiques du match").click();
    await page.addStyleTag({ content: `
      .match-page.is-celebration-mode :is(.match-slide-viewport, .operational-charts-carousel-viewport) { scrollbar-width: auto !important; }
      .match-page.is-celebration-mode :is(.match-slide-viewport, .operational-charts-carousel-viewport)::-webkit-scrollbar { width: 11px; height: 11px; }
    ` });
    await page.evaluate(() => document.fonts.ready);
    const tabs = page.locator(".operational-charts-carousel-dots [role=tab]");
    const measurements = [];
    for (let i = 0; i < 4; i++) {
      await tabs.nth(i).click();
      await expect(tabs.nth(i)).toHaveAttribute("aria-selected", "true");
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      measurements.push(await page.locator(".operational-chart-slide.is-active > :first-child").evaluate(card => {
        const slide = card.closest(".match-slide-viewport")!;
        const frame = card.closest(".operational-charts-carousel-viewport")!.getBoundingClientRect();
        const box = card.getBoundingClientRect();
        return {
          width: frame.width,
          scrolls: slide.scrollHeight > slide.clientHeight,
          clipped: box.left < frame.left - 1 || box.right > frame.right + 1 || card.scrollHeight > card.clientHeight + 1,
        };
      }));
    }
    expect(measurements.some(m => m.scrolls)).toBe(true);
    expect(measurements.some(m => !m.scrolls)).toBe(true);
    expect(new Set(measurements.map(m => m.width)).size).toBe(1);
    expect(measurements.filter(m => m.clipped)).toEqual([]);
  } finally {
    await browser.close();
  }
});

test("Température indisponible : la mention A:G reste lisible sur les 19 résolutions", async ({ page, request }, info) => {
  test.setTimeout(180_000);
  await loginPilot(page, request, "P04", { temperature: false });
  await page.getByRole("button", { name: "02 Feuille de match", exact: true }).click();
  const panel = page.locator(".match-ceremony.is-active .yellow-cards-panel");
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const mode of ["normal", "celebration"]) {
      if (mode === "celebration") await page.getByRole("button", { name: "Mode célébration", exact: true }).click();
      await panel.scrollIntoViewIfNeeded();
      await expect(panel).toContainText("Température : Indisponible");
      const geometry = await panel.evaluate(element => {
        const panelBox = element.getBoundingClientRect();
        const text = [...element.querySelectorAll("small,p")].flatMap(child => {
          const range = document.createRange();
          range.selectNodeContents(child);
          return [...range.getClientRects()];
        });
        return {
          x: Math.max(0, ...text.map(r => Math.max(panelBox.left - r.left, r.right - panelBox.right))),
          y: Math.max(0, ...text.map(r => Math.max(panelBox.top - r.top, r.bottom - panelBox.bottom))),
          page: document.documentElement.scrollWidth - innerWidth,
        };
      });
      expect.soft(geometry.x, `${width}×${height} ${mode} largeur de texte`).toBeLessThanOrEqual(1);
      expect.soft(geometry.y, `${width}×${height} ${mode} hauteur de texte`).toBeLessThanOrEqual(1);
      expect.soft(geometry.page).toBeLessThanOrEqual(1);
      if ([1366, 1440, 390, 320].includes(width) && height !== 650)
        await panel.screenshot({ path: info.outputPath(`${width}x${height}-${mode}-temperature.png`) });
      if (mode === "celebration") await page.getByRole("button", { name: "Sortir du mode Célébration", exact: true }).click();
    }
  }
});

test("Créneaux denses, voyages au clavier et commandes PDF sur les 19 résolutions", async ({ page, request }) => {
  test.setTimeout(180_000);
  const rows = [];
  for (let hour = 13; hour <= 22; hour++) {
    for (let j = 0; j < 12; j++) {
      const code = "TEST-" + hour + "-" + j;
      const start = serial("2026-11-10", hour * 3600 + 60 + j * 10);
      for (const [type, time] of [["DECHG", start], ["ZONAGE", start + (hour % 2 ? 10 : 41) / 1440]]) {
        rows.push(["OPERATEUR FICTIF", time, type, "P-" + code, code, "P04", "EX", 0]);
      }
    }
  }
  const posted = await request.post("http://127.0.0.1:4388/api/agencies/P04/import", {
    headers: { "x-access-code": "CI-ONLY-P04" },
    multipart: { file: { name: "dense.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: rawWorkbook(rows) } },
  });
  expect(posted.status()).toBe(200);
  const series = (await posted.json()).snapshot.hourlyPerformance;
  expect(series).toHaveLength(10);
  expect(series.flatMap((h: { arrivingTravelCodes: string[] }) => h.arrivingTravelCodes)).toHaveLength(120);
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.getByLabel("Code agence").selectOption("P04");
  await page.getByLabel("Code d'accès").fill("CI-ONLY-P04");
  await button("Accéder au match").click();
  await button("02 Feuille de match").click();
  await page.evaluate(() => document.fonts.ready);
  for (const mode of ["normal", "celebration"]) {
    if (mode === "celebration") {
      await button("Aller à Coup de sifflet final").click();
      await button("Mode célébration").click();
    }
    await button("Aller à Statistiques du match").click();
    for (const expanded of [false, true]) {
      if (expanded) await button("Agrandir le graphique").click();
      const svg = page.locator((expanded ? "dialog[open]" : ".performance-chart-panel") + " svg.performance-chart");
      await expect(svg.locator(".performance-chart-travels")).toHaveCount(series.length);
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        const conflicts = await svg.evaluate(root => {
          const labels = [...root.querySelectorAll("text")].map(el => el.getBoundingClientRect());
          return labels.some((a,i) => labels.slice(i+1).some(b =>
            Math.min(a.right,b.right) - Math.max(a.left,b.left) > 1 && Math.min(a.bottom,b.bottom) - Math.max(a.top,b.top) > 1));
        });
        expect.soft(conflicts, width + "x" + height + " " + mode + " expanded=" + expanded).toBe(false);
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        if (!expanded) {
          const pdf = page.locator(".match-pdf-actions button");
          await expect(pdf).toHaveCount(2);
          expect.soft(await pdf.evaluateAll(actions => actions.every(el => {
            const rect = el.getBoundingClientRect(), range = document.createRange();
            range.selectNodeContents(el);
            const controls = document.querySelector(".match-carousel-controls")!.getBoundingClientRect();
            return rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth + 1
              && (rect.right <= controls.left || rect.bottom <= controls.top)
              && [...range.getClientRects()].every(r => r.left >= rect.left-1 && r.right <= rect.right+1);
          })), "PDF " + width + "x" + height + " " + mode).toBe(true);
        }
      }
      const trigger = svg.locator(".performance-chart-travels").nth(4);
      await trigger.scrollIntoViewIfNeeded();
      await trigger.focus();
      const before = await svg.boundingBox();
      await trigger.press("Enter");
      const list = page.getByRole("dialog", { name: "Voyages arrivés à 17h" });
      await expect(list.locator("li")).toHaveText(series[4].arrivingTravelCodes);
      expect(await svg.boundingBox()).toEqual(before);
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      if (expanded) await page.keyboard.press("Escape");
    }
  }
});
