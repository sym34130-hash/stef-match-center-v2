import {expect,test} from '@playwright/test';
import {loginPilot} from './pilot-helpers';

test('V2 native : cartons, écrans et absence de dépendance à des données préchargées', async ({page,request},info) => {
  test.setTimeout(120000);
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const agency=({desktop:'P01',tablet:'P02',mobile:'P03'} as Record<string,string>)[info.project.name];
  const snapshot=await loginPilot(page,request,agency);
  await expect(page.locator('.kickoff-scoreboard small')).toContainText('10/11/2026');
  expect(snapshot.summary.operations).toBe(140);
  expect(snapshot.summary.positions).toBe(100);
  expect(snapshot.operationalScore.indicators).toEqual({passRate:50,loadingPercent:100,unloadingPercent:66.7,possessionPercent:66.7});
  expect(snapshot.yellowCards).toHaveLength(2);
  expect(snapshot.yellowCards.filter((card:{reason:string})=>card.reason==='Pas de prise de temp').map((card:{operationType:string})=>card.operationType)).toEqual(['DECHG']);
  await page.getByRole('button',{name:'02 Feuille de match',exact:true}).click();
  await page.locator('.yellow-cards-disclosure summary').click();
  await expect(page.locator('.yellow-cards-content li')).toHaveCount(2);
  await expect(page.locator('.yellow-cards-content')).toContainText('DECHG');
  for(const mode of ['normal','celebration']) {
    if(mode==='celebration')await page.getByRole('button',{name:'Mode célébration',exact:true}).click();
    for(const element of [page.locator('.yellow-cards-content li').first(),page.locator('.yellow-cards-content li').last()]) {
      await element.scrollIntoViewIfNeeded();await expect(element).toBeInViewport();
    }
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await page.locator('.yellow-cards-panel').screenshot({path:info.outputPath(mode+'-cards.png')});
  }
  await page.getByRole('button',{name:'Sortir du mode Célébration',exact:true}).click();
  for(const name of ['03 Composition','04 Coach','05 BRIEF ÉQUIPE','Import','Guide','Administrateur']) {
    await page.locator('.sidebar').getByRole('button',{name,exact:!['Import','Guide','Administrateur'].includes(name)}).click();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    if(name==='04 Coach')await expect(page.locator('.coach-yellow-list li')).toHaveCount(2);
    if(name==='05 BRIEF ÉQUIPE')await page.getByRole('button',{name:'Quitter le brief équipe',exact:true}).click();
  }
  expect(errors).toEqual([]);
});

test('V2 : les quatre en-têtes gardent la date de début du service après minuit', async ({page,request}) => {
  const {match} = await loginPilot(page,request,'01K',{date:'2026-12-31',startHour:22});
  expect(match.date).toBe('2026-12-31');
  expect(match.lastOperation).toMatch(/^2027-01-01T/);
  const headers = [
    ["01 Coup d'envoi", '.kickoff-scoreboard'],
    ['02 Feuille de match', '.match-ceremony-header'],
    ['03 Composition', '.composition-header'],
    ['04 Coach', '.coach-decision-header'],
  ];
  const visit = (name:string) => page.locator('.sidebar').getByRole('button',{name,exact:true}).click();
  const checkHeaders = async (period:string) => {
    for (const [name,selector] of headers) {
      await visit(name);
      const line = page.locator(selector).getByText(/31\/12\/2026/);
      await expect(line).toBeVisible();
      await expect(line).toContainText(period);
    }
  };
  await checkHeaders('21:30 - 06:30');
  await visit('02 Feuille de match');
  const form = page.locator('.time-range-control');
  await form.getByLabel('Début').selectOption('00:00');
  await form.getByRole('button',{name:'Appliquer'}).click();
  await expect(page.locator('.match-ceremony-header')).toContainText('00:00 - 06:30');
  await page.reload();
  await checkHeaders('00:00 - 06:30');
});

test('V2 : seuls les cartons de la plage active figurent sur la Feuille de match et dans le Coach', async ({page,request},info) => {
  const agency=({desktop:'P01',tablet:'P02',mobile:'P03'} as Record<string,string>)[info.project.name];
  await loginPilot(page,request,agency);
  const match=page.getByRole('button',{name:'02 Feuille de match',exact:true});
  const panel=page.locator('.yellow-cards-content');
  const selectPeriod=async (start:string,end:string) => {
    const form=page.locator('.time-range-control');
    await form.getByLabel('Début').selectOption(start);
    await form.getByLabel('Fin').selectOption(end);
    await form.getByRole('button',{name:'Appliquer'}).click();
  };
  await match.click();
  await expect(panel).toContainText('Température : 1 · Chargement à quai : 1');
  await selectPeriod('13:30','22:30');
  await expect(panel).toContainText('Température : 0 · Chargement à quai : 1');
  await panel.locator('summary').click();
  await expect(panel.locator('li')).toHaveCount(1);
  await expect(panel.locator('li')).toContainText('CHG-FAST');

  await page.reload();
  await page.getByRole('button',{name:'04 Coach',exact:true}).click();
  const coach=page.locator('.coach-yellow-list');
  await expect(coach).toContainText('Température : 0 · Chargement à quai : 1');
  await expect(coach.locator('li')).toHaveCount(1);
  await expect(coach.locator('li')).toContainText('CHG-FAST');
  await match.click();
  await selectPeriod('13:30','15:30');
  await expect(panel).toContainText('Aucun carton jaune dans la plage active.');
  await expect(panel.locator('li')).toHaveCount(0);
  await selectPeriod('13:00','22:30');
  await expect(panel).toContainText('Température : 1 · Chargement à quai : 1');
});
