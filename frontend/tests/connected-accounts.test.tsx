import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConnectedAccounts, OPEN_WHATSAPP_EVENT } from '@/components/ConnectedAccounts';

const calls: { url: string; method?: string }[] = [];
function mock(routes: Record<string, unknown>) {
  calls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method });
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    return new Response(JSON.stringify(key ? routes[key] : {}), { status: key ? 200 : 404 });
  }));
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('settings → connections: WhatsApp and AI Project accounts', () => {
  it('shows who is signed in to both', async () => {
    mock({ '/api/whatsapp/status': { phase: 'open', me: { id: '380957924246:4@s.whatsapp.net', name: 'Eugen' } }, '/api/aiproject/status': { consent: true, connection: 'connected', email: 'a@b.c', user: { name: 'Євгеній', role: 'integrator' } } });
    render(<ConnectedAccounts />);
    expect(await screen.findByText(/Eugen · \+380957924246/)).toBeTruthy();
    expect(await screen.findByText(/Євгеній \(integrator\)/)).toBeTruthy();
  });

  it('switching WhatsApp asks first, logs out, and opens the section for the new QR', async () => {
    mock({ '/api/whatsapp/status': { phase: 'open', me: { name: 'Eugen' } }, '/api/aiproject/status': { consent: false, connection: 'needs-consent', email: '', user: null }, '/api/whatsapp/logout': { phase: 'idle' }, '/api/whatsapp/connect': { phase: 'qr' } });
    const opened = vi.fn(); window.addEventListener(OPEN_WHATSAPP_EVENT, opened);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<ConnectedAccounts />);
    const button = await screen.findByRole('button', { name: /Сменить аккаунт/ });
    fireEvent.click(button);
    expect(calls.some((c) => c.url.endsWith('/logout'))).toBe(false); // declined: nothing happens
    fireEvent.click(button);
    await waitFor(() => expect(opened).toHaveBeenCalled());
    expect(calls.find((c) => c.url.endsWith('/api/whatsapp/logout'))?.method).toBe('POST');
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});
