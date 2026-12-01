// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppContext } from '../context/AppContext';
import Admin from '../components/admin/Admin';
import { fetchAllAdminProfiles } from '../context/adminProfilesService';

vi.mock('../context/adminProfilesService', () => ({ fetchAllAdminProfiles: vi.fn() }));
vi.mock('../context/supabaseClient', () => ({ default: {
  rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
  from: () => ({ select: () => ({
    then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
    order: () => Promise.resolve({ data: [], error: null }),
  }) }),
  channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel; },
  removeChannel: vi.fn(),
} }));
vi.mock('../components/admin/admin_dashboard', () => ({ default: () => null }));
vi.mock('recharts', () => Object.fromEntries([
  'BarChart', 'Bar', 'XAxis', 'YAxis', 'CartesianGrid', 'Tooltip', 'Legend', 'ResponsiveContainer',
].map(name => [name, () => null])));

const load = vi.mocked(fetchAllAdminProfiles);
let downloaded: Blob | undefined;
const createUrl = vi.fn((blob: Blob) => { downloaded = blob; return 'blob:test'; });
function mount() {
  render(<AppContext.Provider value={{ currentUser: { name: 'Admin' }, logout: vi.fn() } as any}><Admin /></AppContext.Provider>);
}
function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(blob); });
}
beforeEach(() => {
  window.history.replaceState({}, '', '/?view=stats');
  localStorage.clear();
  load.mockReset(); createUrl.mockClear(); downloaded = undefined;
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createUrl });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('registration CSV export', () => {
  it('refreshes and exports all rows, including rows beyond 1000 and outside table filters', async () => {
    const rows = Array.from({ length: 1214 }, (_, i) => ({
      id: String(i), user_id: String(i).padStart(6, '0'), name: `Employee ${i}`,
      department: i === 0 ? 'ADMINISTRATION' : 'INFORMATION SYSTEMS', manager_name: 'Manager', score: i,
    }));
    load.mockResolvedValueOnce(rows).mockResolvedValueOnce([...rows, {
      id: 'new', user_id: '009999', name: 'New registration', department: 'INFORMATION SYSTEMS', manager_name: 'Manager', score: 0,
    }]);
    mount();
    const button = screen.getByRole('button', { name: 'Export all CSV' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'ADMINISTRATION' } });
    expect(screen.queryByText('Employee 1213')).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(createUrl).toHaveBeenCalledTimes(1));
    const csv = await readBlob(downloaded!);
    expect(csv.split('\n')).toHaveLength(1216); // Header plus all 1215 current registrations.
    expect(csv).toContain('Employee 1213');
    expect(csv).toContain('New registration');
    expect(csv).toContain('"000000"');
    expect(csv).toContain('manager');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not download a partial CSV after a fetch failure and lets the admin retry', async () => {
    load.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('Second page failed')).mockResolvedValueOnce([]);
    mount();
    const button = screen.getByRole('button', { name: 'Export all CSV' });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('All registrations could not be loaded'));
    expect(createUrl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(load).toHaveBeenCalledTimes(3);
  });
});
