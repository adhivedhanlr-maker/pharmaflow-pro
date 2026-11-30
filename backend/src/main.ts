import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { ValidationPipe } from '@nestjs/common';

import { json, urlencoded } from 'express';

async function bootstrap() {
  if (!process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET environment variable is not set. Refusing to start.');
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // In production the app sits behind the hosting proxy: use the visitor's real IP (from the proxy)
  // so rate limits and audit logs are per user, not one shared limit for everyone.
  if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

  // Increase body limit for Base64 images
  app.use(json({ limit: '10mb' }));
  app.use(urlencoded({ limit: '10mb', extended: true }));

  const allowedOrigins = (process.env.FRONTEND_URL || 'http://localhost:3000')
    .split(',')
    .map(o => o.trim());

  // Base domain for tenant subdomains (e.g. pharmaflow.eflybe.com)
  const baseDomain = process.env.BASE_DOMAIN || 'pharmaflow.eflybe.com';

  app.enableCors({
    origin: (origin: any, callback: any) => {
      // Allow requests with no origin (mobile apps, curl, server-to-server)
      if (!origin) return callback(null, true);
      // Allow explicitly listed origins
      if (allowedOrigins.includes(origin)) return callback(null, true);
      // Allow all subdomains of the base domain (tenant subdomains)
      try {
        const hostname = new URL(origin).hostname;
        if (hostname === baseDomain || hostname.endsWith(`.${baseDomain}`)) {
          return callback(null, true);
        }
      } catch { /* invalid origin URL */ }
      callback(new Error(`CORS: origin ${origin} not allowed`));
    },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    credentials: true,
  });
  app.useGlobalPipes(new ValidationPipe({
    whitelist: true,
    transform: true,
  }));
  await app.listen(process.env.PORT ?? 3001);
}
bootstrap();
