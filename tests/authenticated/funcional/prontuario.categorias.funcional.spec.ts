import { type Page } from '@playwright/test';
import { test, expect } from '../../fixtures/test.fixture';
import { createE2ePatientByApi, deleteE2ePatient } from '../../support/pacientes-helpers';
import { e2eName } from '../../support/crud-helpers';
import { expectErrorToast, expectToast } from '../../support/toast-helpers';

test.describe.configure({ mode: 'serial' });

function picker(page: Page) {
  return page.locator('app-paciente-category-picker');
}

function categoryForm(page: Page) {
  return page.locator('.patient-category-form');
}

async function openDropdown(page: Page): Promise<void> {
  const listbox = page.getByRole('listbox', { name: 'Categorias' });
  if (!(await listbox.isVisible().catch(() => false))) {
    await picker(page).getByRole('button', { name: 'Categorizar paciente' }).click();
  }
  await expect(listbox).toBeVisible();
}

async function createCategoryViaUi(page: Page, name: string, color = '#7C3AED'): Promise<void> {
  await openDropdown(page);
  await page.getByRole('button', { name: 'Criar categoria' }).click();
  const form = categoryForm(page);
  await expect(form).toBeVisible();
  await form.getByRole('textbox', { name: 'Nome da categoria' }).fill(name);
  await form.getByRole('radio', { name: `Cor ${color}` }).click();
  await form.getByRole('button', { name: 'Salvar' }).click();
  await expect(form).toBeHidden();
}

function categoryTag(page: Page, name: string) {
  return picker(page).getByRole('button', { name: `Ver pacientes da categoria ${name}` });
}

test.describe('Prontuário — Categorias do paciente', () => {
  let patientId: string | null = null;
  let patientName = '';
  const categoryA = e2eName('CatA');
  const categoryB = e2eName('CatB');
  let categoryAId = '';

  test.beforeAll(async ({ browser }) => {
    const patient = await createE2ePatientByApi(browser, 'Pront-Cat');
    patientId = patient.id;
    patientName = patient.name;
  });

  test.afterAll(async ({ browser }) => {
    if (patientId) {
      await deleteE2ePatient(browser, patientId);
    }
  });

  test.beforeEach(async ({ appShell, prontuarioPage }) => {
    test.skip(!patientId, 'Paciente E2E não criado');
    await prontuarioPage.goToTab(patientId!, 'informacoes');
    await appShell.dismissBlockingModals();
  });

  test('[PAC-CAT-01] paciente sem categoria mostra "Categorizar" e cria a primeira categoria com cor', async ({
    page,
  }) => {
    await expect(picker(page).getByRole('button', { name: 'Categorizar paciente' })).toContainText('Categorizar');

    await createCategoryViaUi(page, categoryA, '#7C3AED');

    await expectToast(page, /Categoria criada/i);
    const tag = categoryTag(page, categoryA);
    await expect(tag).toBeVisible();
    await expect(tag.locator('.patient-category-picker__dot')).toHaveCSS('background-color', 'rgb(124, 58, 237)');
  });

  test('[PAC-CAT-02] nome vazio mostra validação no campo e mantém a modal aberta (validation)', async ({
    page,
  }) => {
    await openDropdown(page);
    await page.getByRole('button', { name: 'Criar categoria' }).click();
    const form = categoryForm(page);

    await form.getByRole('button', { name: 'Salvar' }).click();

    await expect(form.getByText('Informe o nome da categoria.')).toBeVisible();
    await expect(form).toBeVisible();
  });

  test('[PAC-CAT-03] nome duplicado exibe toast de erro e mantém a modal aberta (error)', async ({ page }) => {
    await openDropdown(page);
    await page.getByRole('button', { name: 'Criar categoria' }).click();
    const form = categoryForm(page);
    await form.getByRole('textbox', { name: 'Nome da categoria' }).fill(categoryA);

    await form.getByRole('button', { name: 'Salvar' }).click();

    await expectErrorToast(page, /já existe|ja existe/i);
    await expect(form).toBeVisible();
  });

  test('[PAC-CAT-04] seleciona mais de uma categoria e mostra uma tag por categoria', async ({ page }) => {
    await createCategoryViaUi(page, categoryB, '#16A34A');
    await expect(categoryTag(page, categoryB)).toBeVisible();

    await expect(categoryTag(page, categoryA)).toBeVisible();
    await expect(categoryTag(page, categoryB)).toBeVisible();
  });

  test('[PAC-CAT-05] desmarcar no dropdown remove só aquela tag e persiste ao recarregar', async ({ page }) => {
    await openDropdown(page);
    await page.getByRole('option', { name: categoryB }).getByRole('button').first().click();

    await expect(categoryTag(page, categoryB)).toBeHidden();
    await expect(categoryTag(page, categoryA)).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(categoryTag(page, categoryA)).toBeVisible();
    await expect(categoryTag(page, categoryB)).toBeHidden();
  });

  test('[PAC-CAT-06] edita nome e cor da categoria pelo lápis do dropdown', async ({ page }) => {
    const renamed = `${categoryA}-ed`;
    await openDropdown(page);
    const option = page.getByRole('option', { name: categoryA });
    await option.hover();
    await option.getByRole('button', { name: `Editar categoria ${categoryA}` }).click();
    const form = categoryForm(page);
    await expect(form.getByRole('textbox', { name: 'Nome da categoria' })).toHaveValue(categoryA);

    await form.getByRole('textbox', { name: 'Nome da categoria' }).fill(renamed);
    await form.getByRole('radio', { name: 'Cor #DC2626' }).click();
    await form.getByRole('button', { name: 'Salvar' }).click();

    await expectToast(page, /Categoria atualizada/i);
    const tag = categoryTag(page, renamed);
    await expect(tag).toBeVisible();
    await expect(tag.locator('.patient-category-picker__dot')).toHaveCSS('background-color', 'rgb(220, 38, 38)');
    categoryAId = renamed;
  });

  test('[PAC-CAT-07] clicar na tag abre a lista de pacientes filtrada pela categoria', async ({ page }) => {
    test.skip(!categoryAId, 'Categoria editada não disponível');

    await categoryTag(page, categoryAId).click();

    await expect(page).toHaveURL(/\/pacientes\/buscar\?.*categoria=\d+/);
    await expect(page.getByText(patientName).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Prontuário' })).toHaveCount(1);
  });

  test('[PAC-CAT-08] falha ao carregar categorias não quebra o cabeçalho do prontuário (error)', async ({
    page,
  }) => {
    await page.route('**/pacientes/categorias', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ erro: 'falha' }) })
    );
    try {
      await page.reload({ waitUntil: 'domcontentloaded' });

      await expectErrorToast(page, /Categoria/i);
      await expect(picker(page).getByRole('button', { name: 'Categorizar paciente' })).toBeVisible();
    } finally {
      await page.unroute('**/pacientes/categorias');
    }
  });
});
