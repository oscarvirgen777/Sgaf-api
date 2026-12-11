
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { getMetadataStorage } from 'class-validator';
import type { Request, Response, NextFunction } from 'express';

import { AppModule } from './app.module';
import { MockPayWebhookDto } from './payments/dto/mockpay-webhook.dto';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Diagnóstico: propiedades que class-validator reconoce en producción.
  const webhookMetadata =
    getMetadataStorage().getTargetValidationMetadatas(
      MockPayWebhookDto,
      '',
      false,
      false,
      undefined,
    );

  console.log(
    '[WEBHOOK DTO METADATA]',
    [...new Set(webhookMetadata.map((item) => item.propertyName))],
  );

  const configService = app.get(ConfigService);

  // Registrar las peticiones al webhook antes de la validación global.
  app.use(
    (req: Request, res: Response, next: NextFunction) => {
      if (req.path === '/webhooks/mockpay') {
        console.log(
          `[WEBHOOK INBOUND] method=${req.method} path=${req.path}`,
        );

        res.on('finish', () => {
          console.log(`[WEBHOOK RESPONSE] status=${res.statusCode}`);
        });
      }

      next();
    },
  );

  // Validación global de DTOs.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('SGAF API')
    .setDescription(
      'API del Sistema de Gestión Académica y Financiera.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(
    app,
    swaggerConfig,
  );

  SwaggerModule.setup('api/docs', app, document);

  const port = Number(configService.get('PORT') ?? 3000);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('La variable PORT no tiene un valor válido.');
  }

  await app.listen(port);
}

bootstrap();
