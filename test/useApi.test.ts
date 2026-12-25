import { useApi } from '../frontend/src/hooks/useApi';

const setAlert = jest.fn();

jest.mock('../frontend/src/contexts/AlertProvider', () => ({
  useAlert: () => ({ setAlert }),
}));
jest.mock('../frontend/src/contexts/CognitoAuthenticationProvider', () => ({
  useTokenContext: () => ({ getIdToken: async () => 'token' }),
}));
jest.mock('../frontend/src/utils/paths', () => ({
  getApiUrl: (path: string) => `https://example.com${path}`,
}));

describe('useApi', () => {
  const fetchMock = jest.spyOn(global, 'fetch');

  beforeEach(() => {
    fetchMock.mockReset();
    setAlert.mockReset();
  });

  afterAll(() => {
    fetchMock.mockRestore();
  });

  const save = () =>
    useApi().apiFetch('POST', '/api/flow-config/test', { id: 'test' });

  it.each([403, 413, 500])('alerts and rejects on HTTP %i', async (status) => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: 'Not saved' }), { status })
    );

    await expect(save()).rejects.toThrow('Not saved');
    expect(setAlert).toHaveBeenCalledTimes(1);
    expect(setAlert).toHaveBeenCalledWith('Not saved', 'error');
  });

  it('alerts and rejects on a network error', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));

    await expect(save()).rejects.toThrow('fetch failed');
    expect(setAlert).toHaveBeenCalledWith('fetch failed', 'error');
  });

  it('returns the body on success', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ id: 'test' }), { status: 201 })
    );

    await expect(save()).resolves.toEqual({ id: 'test' });
    expect(setAlert).not.toHaveBeenCalled();
  });

  it('resolves on 204 No Content', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    await expect(
      useApi().apiFetch('DELETE', '/api/flow-config/test')
    ).resolves.toBeUndefined();
    expect(setAlert).not.toHaveBeenCalled();
  });
});
