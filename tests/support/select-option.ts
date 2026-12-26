import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Selects an option from `@psb/ui-kit` `<Select>` (Base UI combobox trigger + portaled popup).
 */
export async function selectUiOption(
  page: Page,
  trigger: Locator,
  option: string | Readonly<{ label: string }>,
): Promise<void> {
  await trigger.click();
  const popup = page.locator('.psb-select-popup').last();
  await expect(popup).toBeVisible();
  if (typeof option === 'string') {
    await popup.locator(`[data-value="${option}"]`).click();
  } else {
    await popup.getByRole('option', { name: option.label, exact: true }).click();
  }
  await expect(popup).toBeHidden();
}
