import { logEvent, logger } from '../backend/shared/logger';

describe('logEvent', () => {
  it('redacts credentials and keeps the rest of the event', () => {
    const spy = jest
      .spyOn(logger, 'logEventIfEnabled')
      .mockImplementation(() => undefined);
    const event = {
      path: '/api/settings',
      headers: { Authorization: 'Bearer SECRET', Accept: '*/*' },
      multiValueHeaders: { authorization: ['Bearer SECRET'], cookie: ['SECRET'] },
      queryStringParameters: { token: 'SECRET', lang: 'en-US' },
    };

    logEvent(event);

    const logged = JSON.stringify(spy.mock.calls[0][0]);
    expect(logged).not.toContain('SECRET');
    expect(logged).toContain('/api/settings');
    expect(logged).toContain('en-US');
    expect(event.headers.Authorization).toBe('Bearer SECRET');
  });
});
