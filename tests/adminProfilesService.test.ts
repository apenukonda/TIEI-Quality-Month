import { describe, expect, it, vi } from 'vitest';
import { AdminProfile, fetchAllAdminProfiles } from '../context/adminProfilesService';

const fixtures = (count: number): AdminProfile[] => Array.from({ length: count }, (_, i) => ({
  id: String(i).padStart(6, '0'), user_id: String(i).padStart(6, '0'), name: `Employee ${i}`,
  manager_name: 'Manager', score: i % 113,
}));

function mockClient(rows: AdminProfile[], options: {
  rpcMissing?: boolean; managerMissing?: boolean; failAt?: number; cap?: number;
} = {}) {
  const pages: Array<{ source: string; offset: number }> = [];
  const builder = (source: string) => {
    let columns = '';
    const query: any = {
      select: vi.fn((value: string) => { columns = value; return query; }),
      eq: vi.fn(() => query),
      order: vi.fn(() => query),
      range: vi.fn(async (from: number, to: number) => {
        pages.push({ source, offset: from });
        if (source === 'rpc' && options.rpcMissing) return { data: null, error: { code: 'PGRST202' } };
        if (options.managerMissing && columns.includes('manager_name')) return { data: null, error: { code: '42703' } };
        if (options.failAt === from) return { data: null, error: { message: 'Offline' } };
        return { data: rows.slice(from, Math.min(to + 1, from + (options.cap ?? 500))), count: rows.length, error: null };
      }),
    };
    return query;
  };
  const client = { rpc: vi.fn(() => builder('rpc')), from: vi.fn(() => builder('table')) };
  return { client, pages };
}

describe('complete registration loading', () => {
  it.each([0, 1000, 1214, 6501])('loads all %i registrations without a fixed total limit', async (count) => {
    const rows = fixtures(count);
    const { client, pages } = mockClient(rows);
    expect(await fetchAllAdminProfiles(client)).toEqual(rows);
    expect(pages.map(p => p.offset)).toEqual(Array.from({ length: Math.max(1, Math.ceil(count / 500)) }, (_, i) => i * 500));
    expect(client.rpc).toHaveBeenCalledWith('get_admin_profiles', { p_limit: null, p_offset: 0 }, { count: 'exact' });
    expect(client.from).not.toHaveBeenCalled();
  });

  it('continues when the API returns fewer rows than requested', async () => {
    const rows = fixtures(1214);
    const { client } = mockClient(rows, { cap: 200 });
    expect(await fetchAllAdminProfiles(client)).toEqual(rows);
  });

  it('paginates the table fallback and supports older schemas', async () => {
    const rows = fixtures(1214);
    const { client, pages } = mockClient(rows, { rpcMissing: true, managerMissing: true });
    expect(await fetchAllAdminProfiles(client)).toEqual(rows);
    expect(pages.filter(p => p.source === 'table').map(p => p.offset)).toEqual([0, 0, 500, 1000]);
  });

  it.each([false, true])('rejects a failed later page instead of returning a partial export (fallback=%s)', async (rpcMissing) => {
    const { client } = mockClient(fixtures(1214), { rpcMissing, failAt: 1000 });
    await expect(fetchAllAdminProfiles(client)).rejects.toThrow('Offline');
  });

  it('rejects repeated pages and an incomplete result', async () => {
    for (const data of [fixtures(500), []]) {
      const client = { rpc: () => ({ order: () => ({ range: () => ({ data, count: 1214, error: null }) }) }) };
      await expect(fetchAllAdminProfiles(client)).rejects.toThrow('Registrations changed');
    }
  });
});
