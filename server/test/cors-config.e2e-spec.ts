import { createCorsOptions } from '../src/config/cors.config';

describe('CORS configuration', () => {
  it('allows local development frontends with credentials', () => {
    expect(createCorsOptions({ NODE_ENV: 'development' })).toEqual({
      origin: ['http://localhost:5173', 'http://127.0.0.1:5173'], credentials: true,
    });
  });

  it('disables cross-origin access by default in production', () => {
    expect(createCorsOptions({ NODE_ENV: 'production' }).origin).toBe(false);
  });

  it('uses the explicit origin list and supports an empty list for same-origin deployment', () => {
    expect(createCorsOptions({ CORS_ORIGINS: ' https://edu.example.com, https://admin.example.com ' }).origin)
      .toEqual(['https://edu.example.com', 'https://admin.example.com']);
    expect(createCorsOptions({ CORS_ORIGINS: '' }).origin).toBe(false);
  });

  it('rejects a wildcard when credentials are enabled', () => {
    expect(() => createCorsOptions({ CORS_ORIGINS: '*' })).toThrow('CORS_ORIGINS');
  });
});
