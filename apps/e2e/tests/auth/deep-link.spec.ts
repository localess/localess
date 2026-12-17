import { expect, test } from '../support/fixtures';

test.describe('Deep links', () => {
  // signInAs opens a browser with only the session cookie, no localStorage: a private window, or cleared site data.
  test('open their page in a browser that only has the session cookie', async ({ space, createUser, signInAs }) => {
    const user = await createUser({ role: 'VIEWER' });
    const page = await signInAs(user);

    await page.goto('/features/me');
    await expect(page).toHaveURL(/\/features\/me$/);
    await expect(page.getByText(`Email: ${user.email}`)).toBeVisible();

    await page.goto(`/features/spaces/${space.id}/translations`);
    await expect(page).toHaveURL(new RegExp(`/spaces/${space.id}/translations$`));
  });
});

test.describe('A server restart', () => {
  // The proxy's answer while the container restarts, made here: two 503s for the session check, then the server.
  test.use({ allowedAppErrors: [/^server 503 GET \S+\/api\/auth\/me /] });

  test('a page opened meanwhile waits for the server and opens signed in, not on the login page', async ({ page, space }) => {
    let failures = 2;
    await page.route('**/api/auth/me', route =>
      failures-- > 0 ? route.fulfill({ status: 503, body: 'Service Unavailable' }) : route.continue(),
    );

    // Action
    await page.goto(`/features/spaces/${space.id}/translations`);

    // Post-check: the loading screen says why it waits; then the page asked for, signed in.
    await expect(page.getByText('The server is unavailable. Retrying…')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/spaces/${space.id}/translations$`));
    await expect(page.getByRole('button', { name: 'Add Translation' })).toBeVisible();
    await expect(page.getByText('The server is unavailable. Retrying…')).toBeHidden();
    expect(failures).toBeLessThan(0);
  });
});
