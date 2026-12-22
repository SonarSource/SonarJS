import { test } from '@playwright/test';
import 'cypress';
test('ui', async ({ page }) => {
  await page.pause();
  await page.waitForTimeout(1000);
  await page.locator('button').click({ force: true });
});
cy.wrap(value).should('equal', null);
cy.get('li')
  .eq(0)
  .then($item => {
    expect($item.text()).to.equal('abc');
  });
