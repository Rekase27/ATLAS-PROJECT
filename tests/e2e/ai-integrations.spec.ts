import { expect, test } from '@playwright/test';
import { withPersistentContext } from './helpers';

test('dashboard connects explicitly, shows verified metrics and clears dashboard secret on close', async ({ browser, baseURL }) => {
  await withPersistentContext(browser, baseURL!, async ctx => {
    const fakeToken='test-dashboard-token-'.repeat(3);
    let calls=0;
    await ctx.route('https://atlas-test.example.workers.dev/dashboard/**', async route=>{
      const request=route.request();
      const headers={
        'Access-Control-Allow-Origin':new URL(baseURL!).origin,
        'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers':'Authorization, Content-Type',
      };
      if(request.method()==='OPTIONS')return route.fulfill({status:204,headers});
      expect(request.headers().authorization).toBe('Bearer '+fakeToken);
      calls++;
      return route.fulfill({status:200,headers,json:{
        connected:true,version:'0.2.0',commit:'a'.repeat(40),tools:7,skill_count:319,note_count:24,
        write_enabled:false,index_enabled:true,index_count:24,index_total:24,index_omitted:0,
        index_partial:0,index_updated:null,activity:{enabled:true,events:[{
          at:Date.now(),tool:'atlas_get_context',ok:true,source_bytes:1400,excerpt_bytes:200,
          estimated_avoided_tokens:300,
        }]},
      }});
    });
    const page=await ctx.newPage();
    await page.goto('/');
    await page.getByTestId('ai-integrations-button').click();
    const dialog=page.getByRole('dialog',{name:'AI Integrations'});
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Not connected',{exact:true})).toBeVisible();
    expect(calls).toBe(0);
    await dialog.getByLabel('MCP Worker URL').fill('https://atlas-test.example.workers.dev/mcp');
    await dialog.getByLabel('Dashboard token').fill(fakeToken);
    await dialog.getByRole('button',{name:'Connect',exact:true}).click();
    await expect(dialog.getByText('Connected',{exact:true})).toBeVisible();
    await expect(dialog.locator('.ai-metrics').getByText('319',{exact:true})).toBeVisible();
    await expect(dialog.getByText('300',{exact:true})).toBeVisible();
    await expect(dialog.getByText('Context retrieved',{exact:true})).toBeVisible();
    await expect(dialog.getByRole('button',{name:'Publish / refresh index'})).toBeDisabled();
    await dialog.getByRole('button',{name:'Done'}).click();
    await expect(dialog).toBeHidden();
    await page.getByTestId('ai-integrations-button').click();
    await expect(dialog.getByLabel('Dashboard token')).toHaveValue('');
    expect(await page.evaluate(()=>Object.values(localStorage).join(' '))).not.toContain(fakeToken);
    expect(calls).toBe(1);
  });
});
