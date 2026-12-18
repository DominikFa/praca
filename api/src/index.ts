import 'dotenv/config';
import { createApp } from './app';
import { pool } from './config/db';
import { requirePositiveInt } from './util/env';

const PORT = requirePositiveInt('PORT');
const RESERVATION_EXPIRATION_INTERVAL_MS = requirePositiveInt(
  'RESERVATION_EXPIRATION_INTERVAL_MS'
);

async function bootstrap() {
  await pool.query('SELECT 1');
  console.log('Connected to PostgreSQL');

  const { app, reservationService } = createApp();
  reservationService.startExpirationWorker(RESERVATION_EXPIRATION_INTERVAL_MS);

  app.listen(PORT, () => {
    console.log(`API server listening on port ${PORT} (/api)`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});