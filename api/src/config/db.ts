import { Pool } from 'pg';
import { requireEnv, requirePositiveInt } from '../util/env';

export const pool = new Pool({
  host: requireEnv('DB_HOST').trim(),
  port: requirePositiveInt('DB_PORT'),
  user: requireEnv('DB_USER').trim(),
  password: requireEnv('DB_PASSWORD'),
  database: requireEnv('DB_NAME').trim(),
});

export const query = (text: string, params?: unknown[]) => pool.query(text, params);