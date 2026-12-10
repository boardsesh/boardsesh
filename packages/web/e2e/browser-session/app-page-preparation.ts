import type { Page } from '@playwright/test';

/** Prepare App consent handling and error observations without navigating the page. */
export async function prepareAppPage(page: Page): Promise<void> {
  const consentPrompt = page.getByRole('button', { name: 'No thanks', exact: true });
  await page.addLocatorHandler(consentPrompt, async () => {
    await consentPrompt.click();
  });
  // WebKit has left the app tab blank (nothing rendered for two minutes) in a few runs; its own
  // errors go to the run log so the next one says why.
  page.on('pageerror', (error) => console.info(`[app-tab] page error: ${error.name}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      console.info(`[app-tab] console error: ${message.text().slice(0, 300)}`);
    }
  });
}
