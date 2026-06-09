import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Allow the web/native clients (and self-hosted setups) to call the API from a
  // different origin. CORS_ORIGIN is a comma-separated allowlist; defaults to any
  // origin in development.
  const origins = process.env.CORS_ORIGIN?.split(',').map((o) => o.trim());
  app.enableCors({ origin: origins ?? true, credentials: true });
  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
