import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectedAccounts, OPEN_WHATSAPP_EVENT } from '@/components/ConnectedAccounts';

const calls: { url: string; method?: string; body?: unknown }[] = [];
function mock(routes: Record<string, unknown>) {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    return new Response(JSON.stringify(key ? routes[key] : {}), { status: key ? 200 : 404 });
  }));
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const wa = { accounts: [{ id: 'main', name: 'Eugen', phone: '380957924246', active: true, linked: true }, { id: 'wa-2', name: 'Sales', phone: '380501112233', active: false, linked: true }] };
const ap = { consent: true, connection: 'connected', email: 'a@b.c', user: { name: 'Євгеній', role: 'integrator' }, accounts: [{ email: 'a@b.c', name: 'Євгеній', active: true }, { email: 'd@e.f', name: 'Денис', active: false }] };
const routes = { '/api/whatsapp/accounts': wa, '/api/whatsapp/status': { phase: 'open' }, '/api/aiproject/status': ap };

describe('settings → connections: saved WhatsApp and AI Project accounts', () => {
  it('lists every saved account and marks the active one', async () => {
    mock(routes);
    render(<ConnectedAccounts />);
    expect(await screen.findByText('Sales')).toBeTruthy();
    expect(screen.getByText('Денис')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Переключиться/ })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Открыть' })).toHaveLength(2); // the active ones
  });

  it('switching a WhatsApp number is one click and sends no logout', async () => {
    mock({ ...routes, '/api/whatsapp/accounts/switch': { accounts: wa.accounts } });
    render(<ConnectedAccounts />);
    fireEvent.click((await screen.findAllByRole('button', { name: /Переключиться/ }))[0]);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/accounts/switch'))?.body).toEqual({ id: 'wa-2' }));
    expect(calls.some((c) => c.url.endsWith('/logout'))).toBe(false);
  });

  it('switching an AI Project account is one click and needs no password', async () => {
    mock({ ...routes, '/api/aiproject/auth/switch': ap });
    render(<ConnectedAccounts />);
    fireEvent.click((await screen.findAllByRole('button', { name: /Переключиться/ }))[1]);
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/auth/switch'))?.body).toEqual({ email: 'd@e.f' }));
  });

  it('removing an account asks first and does nothing when declined', async () => {
    mock(routes);
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ConnectedAccounts />);
    fireEvent.click(await screen.findByRole('button', { name: /Убрать аккаунт Sales/ }));
    expect(calls.some((c) => c.url.endsWith('/accounts/remove'))).toBe(false);
  });

  it('adding a WhatsApp number opens the section for its QR code; adding an AI Project account asks for e-mail and password', async () => {
    mock({ ...routes, '/api/whatsapp/accounts/add': { accounts: wa.accounts }, '/api/aiproject/auth/login': ap });
    const opened = vi.fn(); window.addEventListener(OPEN_WHATSAPP_EVENT, opened);
    render(<ConnectedAccounts />);
    fireEvent.click(await screen.findByRole('button', { name: /Добавить номер/ }));
    await waitFor(() => expect(opened).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: /Добавить аккаунт/ }));
    fireEvent.change(screen.getByLabelText('Email аккаунта AI Project'), { target: { value: 'x@y.z' } });
    fireEvent.change(screen.getByLabelText('Пароль аккаунта AI Project'), { target: { value: 'secret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: /Войти и добавить/ }));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/auth/login'))?.body).toEqual({ email: 'x@y.z', password: 'secret-pass' }));
  });
});
