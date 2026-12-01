export type AdminProfile = {
  id: string;
  user_id: string;
  name: string;
  department?: string | null;
  designation?: string | null;
  manager_name?: string | null;
  score?: number | null;
};

const PAGE_SIZE = 500;
type Page = { data: AdminProfile[] | null; error: any; count: number | null };

// Publish only a complete result. A later page failure must not become a partial CSV.
async function collectPages(fetchPage: (offset: number) => PromiseLike<Page>, first: Page) {
  const profiles: AdminProfile[] = [];
  const seen = new Set<string>();
  let page = first;
  while (true) {
    if (page.error) throw new Error(page.error.message || 'Registrations could not be loaded.');
    if (!Array.isArray(page.data)) throw new Error('Invalid registrations response.');
    for (const profile of page.data) {
      if (!profile.id || seen.has(profile.id)) {
        throw new Error('Registrations changed while loading. Please try again.');
      }
      seen.add(profile.id);
      profiles.push(profile);
    }
    if (page.count != null) {
      if (profiles.length === page.count) return profiles;
      if (profiles.length > page.count || page.data.length === 0) {
        throw new Error('Registrations changed while loading. Please try again.');
      }
    } else if (page.data.length < PAGE_SIZE) {
      return profiles;
    }
    // Advance by what the API actually returned, even if its configured cap is smaller.
    page = await fetchPage(profiles.length);
  }
}

export async function fetchAllAdminProfiles(client: any): Promise<AdminProfile[]> {
  const rpcPage = (offset: number) => client
    // Disable the function's internal LIMIT; paginate its full result through the API.
    .rpc('get_admin_profiles', { p_limit: null, p_offset: 0 }, { count: 'exact' })
    .order('id', { ascending: true })
    .range(offset, offset + PAGE_SIZE - 1);
  const first = await rpcPage(0);
  if (!first.error) return collectPages(rpcPage, first);

  // Support installations where the RPC or manager_name column is not installed yet.
  let includeManager = true;
  const tablePage = async (offset: number): Promise<Page> => {
    const query = () => client.from('profiles')
      .select(`id, user_id, name, department, designation, score${includeManager ? ', manager_name' : ''}`, { count: 'exact' })
      .eq('role', 'user')
      .order('id', { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    let page = await query();
    if (includeManager && page.error && ['42703', 'PGRST204'].includes(page.error.code)) {
      includeManager = false;
      page = await query();
    }
    return page;
  };
  return collectPages(tablePage, await tablePage(0));
}
