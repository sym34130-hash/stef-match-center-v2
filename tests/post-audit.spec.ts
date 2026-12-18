import { expect, test, type Page } from "@playwright/test";
import { loginPilot } from "./pilot-helpers";
import { pilotWorkbook } from "./fixtures/pilot-workbook.mjs";

const agencyFor = { desktop: "P01", tablet: "P02", mobile: "P03" };
const api = (agency: string) => `http://127.0.0.1:4388/api/agencies/${agency}`;
const headers = (agency: string) => ({ "x-access-code": `CI-ONLY-${agency}` });

async function brief(page: Page) {
  await page.getByRole("button", { name: "05 BRIEF ÉQUIPE", exact: true }).click();
}

test("Brief : conflit réel, reprise réseau, annulation et changement d’agence", async ({ page, request }, info) => {
  const agency = agencyFor[info.project.name as keyof typeof agencyFor];
  const snapshot = await loginPilot(page, request, agency);
  const scope = api(agency);
  const route = scope + "/causerie?matchDate=" + snapshot.match.date;
  const previous = await (await request.get(route, { headers: headers(agency) })).json();
  const saved = await request.post(scope + "/causerie", {
    headers: headers(agency),
    data: { matchDate: snapshot.match.date, expectedRevision: previous.causerieRevision, plan: { briefLayoutVersion: 2, attack: ["Plan initial"] } },
  });
  expect(saved.ok()).toBe(true);
  await brief(page);
  const text = page.locator(".tv-plan-column.attack .tv-plan-content");
  await expect(text).toHaveText("Plan initial");
  const field = page.getByLabel("Service client, contenu du brief");
  const save = page.getByRole("button", { name: "Enregistrer", exact: true });

  await page.getByRole("button", { name: "Écrire", exact: true }).click();
  await field.fill("Brouillon non écrasé");
  const competing = await request.post(scope + "/causerie", {
    headers: headers(agency),
    data: {
      matchDate: snapshot.match.date, expectedRevision: (await saved.json()).causerieRevision,
      plan: { briefLayoutVersion: 2, attack: ["Version du second client"] },
    },
  });
  expect(competing.ok()).toBe(true);
  const conflict = page.waitForResponse(r => r.url().endsWith("/causerie") && r.request().method() === "POST");
  await save.click();
  expect((await conflict).status()).toBe(409);
  await expect(field).toHaveValue("Brouillon non écrasé");
  await page.getByRole("button", { name: /charger la version serveur/ }).click();
  await expect(text).toHaveText("Version du second client");

  await page.getByRole("button", { name: "Écrire", exact: true }).click();
  await field.fill("Brouillon à annuler");
  await page.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(text).toHaveText("Version du second client");

  await page.getByRole("button", { name: "Écrire", exact: true }).click();
  await field.fill("Reprise après déconnexion");
  const saveUrl = "**/api/agencies/" + agency + "/causerie";
  await page.route(saveUrl, route => route.request().method() === "POST" ? route.abort("internetdisconnected") : route.continue());
  await save.click();
  await expect(page.getByText("Sauvegarde locale uniquement")).toBeVisible();
  await expect(field).toHaveValue("Reprise après déconnexion");
  expect((await (await request.get(route, { headers: headers(agency) })).json()).plan.attack[0]).toBe("Version du second client");
  await page.unroute(saveUrl);
  const resumed = page.waitForResponse(r => r.url().endsWith("/causerie") && r.request().method() === "POST");
  await save.click();
  expect((await resumed).status()).toBe(200);
  await expect(text).toHaveText("Reprise après déconnexion");

  await page.getByRole("button", { name: "Quitter le brief équipe" }).click();
  await page.getByRole("button", { name: "Changer d'agence" }).click();
  await page.getByLabel("Code agence").selectOption("P04");
  await page.getByLabel("Code d'accès").fill("CI-ONLY-P04");
  await page.getByRole("button", { name: "Accéder au match" }).click();
  await expect(page.locator(".sidebar")).toBeVisible();
  await expect(page.getByText("Reprise après déconnexion")).toHaveCount(0);
});

test("Composition personnalisée, fiche et saisies du Coach sur le serveur local", async ({ page, request }, info) => {
  const agency = agencyFor[info.project.name as keyof typeof agencyFor];
  const snapshot = await loginPilot(page, request, agency);
  await page.getByRole("button", { name: "03 Composition", exact: true }).click();
  await page.getByRole("button", { name: "1ère mi-temps", exact: true }).click();
  await expect(page.getByRole("button", { name: "1ère mi-temps", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Début de la vue personnalisée").selectOption("13:00");
  await page.getByLabel("Fin de la vue personnalisée").selectOption("17:30");
  const composed = page.waitForResponse(r => r.url().endsWith("/composition-range") && r.request().method() === "POST");
  await page.locator(".composition-custom-range").getByRole("button", { name: "Afficher", exact: true }).click();
  expect((await composed).status()).toBe(200);
  await expect(page.locator(".composition-period-label")).toContainText("13:00 - 17:30");

  await page.getByRole("button", { name: "02 Feuille de match", exact: true }).click();
  await page.getByRole("button", { name: "Aller à Cérémonie des performances", exact: true }).click();
  await page.locator(".awards-ceremony.is-active").getByText("Voir sa fiche").first().click();
  await expect(page.getByText("Rôle observé", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "04 Coach", exact: true }).click();
  const red = page.getByRole("region", { name: "Cartons rouges" });
  await red.getByRole("button", { name: "Saisir" }).click();
  const redField = page.getByLabel("Cartons rouges manuels");
  await redField.fill("Brouillon sans sauvegarde");
  await red.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(red).not.toContainText("Brouillon sans sauvegarde");
  await red.getByRole("button", { name: "Saisir" }).click();
  await redField.fill("Alerte fictive");
  await red.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(red).toContainText("Alerte fictive");

  await page.getByRole("button", { name: "Écrire le Mercato" }).click();
  await page.getByLabel("Nouvel arrivant du mercato").fill("JOUEUR FICTIF");
  await page.getByRole("button", { name: "Homme pour JOUEUR FICTIF" }).click();
  await page.getByRole("button", { name: "Enregistrer le Mercato" }).click();
  await expect(page.getByText("Mercato enregistré et synchronisé", { exact: false })).toBeVisible();
  const state = await (await request.get(api(agency) + "/causerie?matchDate=" + snapshot.match.date, { headers: headers(agency) })).json();
  expect(state.plan.redCards).toBe("Alerte fictive");
  expect(state.plan.mercato).toBe("JOUEUR FICTIF");
  expect(Object.values(state.plan.mercatoProfiles)).toEqual(["male"]);
});

test("Saisies manuelles et administration après actualisation", async ({ page, request }, info) => {
  const agency = agencyFor[info.project.name as keyof typeof agencyFor];
  const snapshot = await loginPilot(page, request, agency);
  const match = page.getByRole("button", { name: "02 Feuille de match", exact: true });
  const edit = page.getByRole("button", { name: "Modifier les chiffres", exact: true });
  await match.click();
  await edit.click();
  const staff = page.getByLabel("Effectif prévu du jour");
  const injuries = page.getByLabel("Nombre de blessures A.T");
  await staff.fill("12");
  await injuries.selectOption("2");
  await page.getByRole("button", { name: "Enregistrer les chiffres", exact: true }).click();
  await expect(edit).toBeVisible();
  await page.reload();
  await match.click();
  await edit.click();
  await expect(staff).toHaveValue("12");
  await expect(injuries).toHaveValue("2");
  await staff.fill("99");
  await page.locator(".match-kpi-actions").getByRole("button", { name: "Annuler", exact: true }).click();
  await edit.click();
  await expect(staff).toHaveValue("12");
  await page.locator(".match-kpi-actions").getByRole("button", { name: "Annuler", exact: true }).click();
  const latest = await (await request.get(api(agency) + "/snapshot", { headers: headers(agency) })).json();
  expect(latest.snapshot.operationalScore.indicators).toEqual(snapshot.operationalScore.indicators);

  await page.locator(".sidebar").getByRole("button", { name: /Administrateur/ }).click();
  const target = page.getByLabel("Cible zonage LIGUE 1", { exact: true });
  const old = await target.inputValue();
  const next = old === "27" ? "28" : "27";
  const updated = page.waitForResponse(r => r.url().endsWith("/league-configs") && r.request().method() === "PUT");
  await target.selectOption(next);
  expect((await updated).status()).toBe(200);
  const state = await (await request.get(api(agency) + "/league-configs", { headers: headers(agency) })).json();
  expect(state.configs.find((x: { id: string }) => x.id === "argent").zonageMinutes).toBe(Number(next));
});

test("Brouillon après fermeture : récupération, conflit concurrent et abandon volontaire", async ({ page, context, request }, info) => {
  const agency = agencyFor[info.project.name as keyof typeof agencyFor];
  const snapshot = await loginPilot(page, request, agency);
  const scope = api(agency) + "/causerie";
  const matchDate = snapshot.match.date;
  const read = async () => (await request.get(scope + "?matchDate=" + matchDate, { headers: headers(agency) })).json();
  const write = async (value: string) => {
    const response = await request.post(scope, {
      headers: headers(agency),
      data: { matchDate, expectedRevision: (await read()).causerieRevision, plan: { briefLayoutVersion: 2, attack: [value] } },
    });
    expect(response.status()).toBe(200);
  };
  await write("Brief de départ");
  const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
  const field = (p: Page) => p.getByLabel("Service client, contenu du brief");
  await brief(page);
  await expect(page.locator(".tv-plan-column.attack .tv-plan-content")).toHaveText("Brief de départ");
  await button(page, "Écrire").click();
  await field(page).fill("Texte à reprendre");
  await page.route("**/causerie", route => route.abort("internetdisconnected"));
  await button(page, "Enregistrer").click();
  await expect(page.getByText("Sauvegarde locale uniquement")).toBeVisible();
  await page.close();
  expect((await read()).plan.attack[0]).toBe("Brief de départ");
  await write("Nouvelle version partagée");
  const fresh = await context.newPage();
  await fresh.goto("/");
  await fresh.getByLabel("Code agence").selectOption(agency);
  await fresh.getByLabel("Code d'accès").fill("CI-ONLY-" + agency);
  await button(fresh, "Accéder au match").click();
  await brief(fresh);
  await expect(fresh.locator(".tv-plan-column.attack .tv-plan-content")).toHaveText("Nouvelle version partagée");
  await button(fresh, "Écrire").click();
  await expect(field(fresh)).toHaveValue("Texte à reprendre");
  await expect(fresh.getByText("Brouillon récupéré")).toBeVisible();
  await field(fresh).fill("Texte repris");
  const response = fresh.waitForResponse(r => r.url().endsWith("/causerie") && r.request().method() === "POST");
  await button(fresh, "Enregistrer").click();
  expect((await response).status()).toBe(409);
  expect((await read()).plan.attack[0]).toBe("Nouvelle version partagée");
  await expect(field(fresh)).toHaveValue("Texte repris");
  await button(fresh, "Annuler").click();
  await button(fresh, "Écrire").click();
  await expect(field(fresh)).toHaveValue("Nouvelle version partagée");
  await expect(fresh.getByText("Brouillon récupéré")).toHaveCount(0);
});

test("Réessai manuel après confirmation perdue : un seul import appliqué", async ({ page, request }, info) => {
  const agency = agencyFor[info.project.name as keyof typeof agencyFor];
  await loginPilot(page, request, agency);
  await page.locator(".sidebar").getByRole("button", { name: "Import" }).click();
  await page.locator('.import-page input[accept=".xlsx"]').setInputFiles({
    name: "nouveau.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: pilotWorkbook(agency, { temperature: false }),
  });
  const send = page.getByRole("button", { name: "Contrôler et importer Excel" });
  const url = "**/api/agencies/" + agency + "/import";
  const revision = async () => (await (await request.get(api(agency) + "/sync-state", { headers: headers(agency) })).json()).snapshotRevision;
  const before = await revision();
  let requests = 0;
  await page.route(url, async route => {
    requests++;
    expect((await route.fetch()).status()).toBe(200);
    await route.abort("failed");
  });
  await send.click();
  await expect(page.getByText(/Confirmation de l.import indisponible/)).toBeVisible();
  expect(requests).toBe(1);
  const after = await revision();
  expect(after).not.toBe(before);
  await page.unroute(url);
  const retry = page.waitForResponse(url);
  await send.click();
  expect((await retry).status()).toBe(409);
  await expect(page.getByText(/Aucun nouvel import effectué/)).toBeVisible();
  expect(await revision()).toBe(after);
});
