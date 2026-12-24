import './server/src/config/load-env.ts';
import { databaseConnection } from './server/src/lib/database-options.ts';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: databaseConnection(env('DATABASE_URL')).prismaUrl,
  },
});
