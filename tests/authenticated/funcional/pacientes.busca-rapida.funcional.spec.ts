import { type Page } from '@playwright/test';
import { test, expect } from '../../fixtures/test.fixture';
import { createAuthenticatedE2eContext, deletePatientByApi, e2eName, readAccessToken } from '../../support/crud-helpers';
import { e2eEnv } from '../../support/env';
import { createE2ePatientByApi, deleteE2ePatient } from '../../support/pacientes-helpers';

test.describe.configure({ mode: 'serial' });

const SEARCH_INPUT_LABEL = 'Buscar paciente por nome, CPF ou telefone';

function quickSearchDialog(page: Page) {
  return page.locator('.patient-quick-search');
}

async function openQuickSearch(page: Page, shortcut: 'Control+K' | 'Meta+K'): Promise<void> {
  // O componente carrega de forma lazy no shell; repete o atalho até ele responder.
  await expect(async () => {
    if (!(await quickSearchDialog(page).isVisible())) {
      await page.keyboard.press(shortcut);
    }
    await expect(quickSearchDialog(page)).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
}

function buildValidCpf(): { digits: string; masked: string } {
  const base = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  const check = (nums: number[]): number => {
    const factor = nums.length + 1;
    const sum = nums.reduce((acc, n, i) => acc + n * (factor - i), 0);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  const d1 = check(base);
  const d2 = check([...base, d1]);
  const digits = [...base, d1, d2].join('');
  const masked = `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  return { digits, masked };
}

test.describe('Pacientes — Busca rápida (Ctrl/Cmd+K)', () => {
  let patientId: string | null = null;
  let patientName = '';
  let docPatient: { id: string; name: string; cpfDigits: string; phoneTail: string } | null = null;

  test.beforeAll(async ({ browser }) => {
    const patient = await createE2ePatientByApi(browser, 'BuscaRapida');
    patientId = patient.id;
    patientName = patient.name;
  });

  test.beforeAll(async ({ browser }) => {
    const context = await createAuthenticatedE2eContext(browser);
    const page = await context.newPage();
    await page.goto('/');
    const token = await readAccessToken(page);
    if (token) {
      const cpf = buildValidCpf();
      const phoneTail = String(Date.now()).slice(-8);
      const docName = e2eName('BuscaDoc');
      const response = await context.request.post(`${e2eEnv.apiUrl}/pacientes`, {
        headers: { Authorization: `Bearer ${token}` },
        data: {
          nome_completo: docName,
          cpf: cpf.masked,
          data_nascimento: '',
          sexo: '',
          celular_whatsapp: `5511${phoneTail}`,
          convenio: 'Particular',
        },
      });
      if (response.ok()) {
        const body = (await response.json()) as Record<string, unknown>;
        const data = (body['data'] ?? body) as Record<string, unknown>;
        const id = String(data['id'] ?? (data['paciente'] as Record<string, unknown> | undefined)?.['id'] ?? '');
        if (id) {
          docPatient = { id, name: docName, cpfDigits: cpf.digits, phoneTail };
        }
      }
    }
    await context.close();
  });

  test.afterAll(async ({ browser }) => {
    if (patientId) {
      await deleteE2ePatient(browser, patientId);
    }
    if (docPatient) {
      const context = await createAuthenticatedE2eContext(browser);
      const page = await context.newPage();
      await page.goto('/');
      const token = await readAccessToken(page);
      if (token) {
        await deletePatientByApi(context.request, token, docPatient.id);
      }
      await context.close();
    }
  });

  test.beforeEach(async ({ appShell }) => {
    test.skip(!patientId, 'Paciente E2E não criado');
    await appShell.navigateTo('/configuracoes');
    await appShell.dismissBlockingModals();
  });

  test('[PAC-QS-01] Ctrl+K em Configurações busca o paciente e abre o prontuário', async ({ page }) => {
    await openQuickSearch(page, 'Control+K');

    const dialog = quickSearchDialog(page);
    await dialog.getByRole('textbox', { name: SEARCH_INPUT_LABEL }).fill(patientName);
    await dialog.getByRole('option', { name: patientName }).click();

    await expect(page).toHaveURL(new RegExp(`/pacientes/${patientId}/edit`), { timeout: 30_000 });
    await expect(dialog).toBeHidden();
  });

  test('[PAC-QS-02] Cmd+K (Mac) abre a busca e Enter seleciona o primeiro resultado', async ({ page }) => {
    await openQuickSearch(page, 'Meta+K');

    const input = quickSearchDialog(page).getByRole('textbox', { name: SEARCH_INPUT_LABEL });
    await expect(input).toBeFocused();
    await input.fill(patientName);
    await expect(quickSearchDialog(page).getByRole('option', { name: patientName })).toBeVisible();
    await input.press('Enter');

    await expect(page).toHaveURL(new RegExp(`/pacientes/${patientId}/edit`), { timeout: 30_000 });
  });

  test('[PAC-QS-03] exibe "Paciente não encontrado" para nome inexistente (error)', async ({ page }) => {
    await openQuickSearch(page, 'Control+K');

    const dialog = quickSearchDialog(page);
    await dialog.getByRole('textbox', { name: SEARCH_INPUT_LABEL }).fill('Zzxqwv Inexistente 9981');

    await expect(dialog.getByText('Paciente não encontrado.')).toBeVisible();
    await expect(dialog.getByRole('option')).toHaveCount(0);
  });

  test('[PAC-QS-04] Esc fecha a busca', async ({ page }) => {
    await openQuickSearch(page, 'Control+K');

    await page.keyboard.press('Escape');

    await expect(quickSearchDialog(page)).toBeHidden();
    await expect(page).toHaveURL(/\/configuracoes/);
  });

  test('[PAC-QS-05] clique fora da busca fecha o modal', async ({ page }) => {
    await openQuickSearch(page, 'Control+K');

    await page.mouse.click(5, 400);

    await expect(quickSearchDialog(page)).toBeHidden();
  });

  test('[PAC-QS-06] Ctrl+K novamente alterna e fecha a busca', async ({ page }) => {
    await openQuickSearch(page, 'Control+K');

    await page.keyboard.press('Control+K');

    await expect(quickSearchDialog(page)).toBeHidden();
  });

  test('[PAC-QS-07] termo com menos de 2 letras mostra apenas a dica (validation)', async ({ page }) => {
    await openQuickSearch(page, 'Control+K');

    const dialog = quickSearchDialog(page);
    await dialog.getByRole('textbox', { name: SEARCH_INPUT_LABEL }).fill('a');

    await expect(dialog.getByText('Digite o nome, CPF ou telefone do paciente (mínimo 2 caracteres).')).toBeVisible();
    await expect(dialog.getByText('Paciente não encontrado.')).toBeHidden();
  });

  test('[PAC-QS-08] falha da API mostra mensagem de erro na busca (error)', async ({ page }) => {
    await page.route('**/pacientes/buscar**', (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'fail' }) })
    );
    try {
      await openQuickSearch(page, 'Control+K');
      const dialog = quickSearchDialog(page);
      await dialog.getByRole('textbox', { name: SEARCH_INPUT_LABEL }).fill(patientName);

      await expect(dialog.getByText(/Não foi possível buscar pacientes agora/)).toBeVisible();
    } finally {
      await page.unroute('**/pacientes/buscar**');
    }
  });

  test('[PAC-QS-09] busca por CPF (com máscara) encontra o paciente', async ({ page }) => {
    test.skip(!docPatient, 'Paciente com CPF não criado');
    const cpf = docPatient!.cpfDigits;
    const masked = `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
    await openQuickSearch(page, 'Control+K');

    const dialog = quickSearchDialog(page);
    await dialog.getByRole('textbox', { name: SEARCH_INPUT_LABEL }).fill(masked);

    await expect(dialog.getByRole('option', { name: new RegExp(docPatient!.name) })).toBeVisible();
  });

  test('[PAC-QS-10] busca por telefone encontra o paciente', async ({ page }) => {
    test.skip(!docPatient, 'Paciente com telefone não criado');
    await openQuickSearch(page, 'Control+K');

    const dialog = quickSearchDialog(page);
    await dialog.getByRole('textbox', { name: SEARCH_INPUT_LABEL }).fill(docPatient!.phoneTail);

    await expect(dialog.getByRole('option', { name: new RegExp(docPatient!.name) })).toBeVisible();
  });

  test('[PAC-QS-11] CPF inexistente exibe "Paciente não encontrado" (error)', async ({ page }) => {
    await openQuickSearch(page, 'Control+K');

    const dialog = quickSearchDialog(page);
    await dialog.getByRole('textbox', { name: SEARCH_INPUT_LABEL }).fill('000.000.000-00');

    await expect(dialog.getByText('Paciente não encontrado.')).toBeVisible();
  });
});
