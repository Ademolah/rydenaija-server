import { env } from './env.js';

export const getAllowedCorsOrigins = (): string[] => {
  const origins = env.CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  if (env.NODE_ENV === 'production') {
    if (origins.length === 0) {
      throw new Error('CORS_ORIGIN must include at least one origin in production');
    }
    for (const origin of origins) {
      if (origin === '*') {
        throw new Error('Wildcard CORS_ORIGIN (*) is forbidden in production');
      }
      if (!origin.startsWith('https://')) {
        throw new Error(`Production CORS_ORIGIN must use https:// (got ${origin})`);
      }
    }
  }

  return origins;
};
