import {expect, type APIRequestContext, type Page} from '@playwright/test';
import {pilotWorkbook} from './fixtures/pilot-workbook.mjs';

export async function loginPilot(page: Page, request: APIRequestContext, agency: string, options: { temperature?: boolean; date?: string; startHour?: number } = {}) {
  const response = await request.post(`http://127.0.0.1:4388/api/agencies/${agency}/import`, {
    headers: {'x-access-code':`CI-ONLY-${agency}`},
    multipart:{file:{name:'synthetic-AH.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:pilotWorkbook(agency, options)}},
  });
  expect(response.status(),await response.text()).toBe(200);
  const snapshot = (await response.json()).snapshot;
  await page.goto('/');
  await expect(page.getByText('V2 — Pilote', {exact:true}).first()).toBeVisible();
  await page.getByLabel('Code agence').selectOption(agency);
  await page.getByLabel("Code d'accès").fill(`CI-ONLY-${agency}`);
  await page.getByRole('button',{name:'Accéder au match',exact:true}).click();
  return snapshot;
}
