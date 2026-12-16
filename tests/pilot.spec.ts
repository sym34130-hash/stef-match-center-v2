import {expect,test} from '@playwright/test';
import {loginPilot} from './pilot-helpers';

test('V2 native : cartons, écrans et absence de dépendance à des données préchargées', async ({page,request},info) => {
  test.setTimeout(120000);
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const agency=({desktop:'P01',tablet:'P02',mobile:'P03'} as Record<string,string>)[info.project.name];
  const snapshot=await loginPilot(page,request,agency);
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
