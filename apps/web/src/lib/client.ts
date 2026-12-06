import { BrieflyClient } from '@briefly/api-client';

const TOKEN_STORAGE_KEY = 'briefly_access_token';

export const brieflyApi = new BrieflyClient({
  baseUrl: '',
  getToken: () => {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  },
});
