import { expect, test } from '@playwright/test';
import { withPersistentContext, readVaultFile, writeVaultFile } from './helpers';

test('history restores a previous version without overwriting and sidebar is resizable',async({browser,baseURL})=>{
  await withPersistentContext(browser,baseURL!,async ctx=>{
    const page=await ctx.newPage();await page.goto('/');
    await expect(page.getByRole('heading',{name:'Your vault is empty'})).toBeVisible();
    await writeVaultFile(page,'Journal.md','previous thought');
    await page.reload();
    await page.getByRole('tree').getByRole('button',{name:'Journal',exact:true}).click();
    await expect(page.getByLabel('Note text')).toHaveValue('previous thought');
    await page.getByLabel('Note text').fill('new thought');
    await expect(page.getByTestId('save-status')).toHaveText('Saved',{timeout:8000});
    await page.getByRole('button',{name:'Note history'}).click();
    const history=page.getByRole('dialog',{name:'Note history'});
    await expect(history.getByText('previous thought',{exact:true})).toBeVisible();
    await expect(history.getByText('new thought',{exact:true})).toBeVisible();
    await history.getByRole('button',{name:'Restore as copy'}).click();
    await expect(page.locator('#note-title')).toHaveText('Journal (restored version)');
    expect(await readVaultFile(page,'Journal.md')).toBe('new thought');
    expect(await readVaultFile(page,'Journal (restored version).md')).toBe('previous thought');
    const separator=page.getByRole('separator',{name:'Resize sidebar'});
    const before=Number(await separator.getAttribute('aria-valuenow'));
    await separator.focus();await separator.press('ArrowRight');
    await expect(separator).toHaveAttribute('aria-valuenow',String(before+16));
  },{width:1180,height:820});
});

test('first installation caches shell assets and reopens the vault offline',async({browser,baseURL})=>{
  await withPersistentContext(browser,baseURL!,async ctx=>{
    const page=await ctx.newPage();await page.goto('/');
    await expect(page.getByRole('heading',{name:'Your vault is empty'})).toBeVisible();
    await writeVaultFile(page,'Offline.md','offline content');
    await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
    await ctx.setOffline(true);
    await page.reload();
    await page.getByRole('tree').getByRole('button',{name:'Offline',exact:true}).click();
    await expect(page.getByLabel('Note text')).toHaveValue('offline content');
    await ctx.setOffline(false);
  });
});
