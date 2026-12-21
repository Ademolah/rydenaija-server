import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:8081'),

  // Supabase
  SUPABASE_URL: z.string().url('SUPABASE_URL must be a valid URL'),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(20, 'SUPABASE_PUBLISHABLE_KEY is required'),
  SUPABASE_SECRET_KEY: z.string().min(20, 'SUPABASE_SECRET_KEY is required'),
  SUPABASE_JWKS_URL: z.string().url().optional(),

  // Redis
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),

  // Security & Hashing
  NIN_HASH_PEPPER: z.string().min(32, 'NIN_HASH_PEPPER must be at least 32 characters'),

  // Nigerian Payment & KYC Integrations
  PAYSTACK_SECRET_KEY: z.string().min(10, 'PAYSTACK_SECRET_KEY is required'),
  TERMII_API_KEY: z.string().optional(),
  DOJAH_APP_ID: z.string().optional(),
  DOJAH_SECRET_KEY: z.string().optional(),
  DOJAH_BASE_URL : z.string().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;