
import {
  ValidationPipe,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Request, Response, NextFunction } from 'express';

import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);
  const logger = new Logger('WebhookDiagnostics');

  // Registrar las peticiones y respuestas del webhook.
  app.use(
    (req: Request, res: Response, next: NextFunction) => {
      if (req.path === '/webhooks/mockpay') {
        logger.log(
          `INBOUND method=${req.method} path=${req.path}`,
        );

        res.on('finish', () => {
          logger.log(`RESPONSE status=${res.statusCode}`);
        });
      }

      next();
    },
  );

  // ValidaciÃ³n global con diagnÃ³stico seguro.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: false,
      transform: true,
      exceptionFactory: (errors) => {
        const details = errors.map((error) => ({
          property: error.property,
          constraints: Object.keys(error.constraints ?? {}),
          children: error.children?.map((child) => ({
            property: child.property,
            constraints: Object.keys(child.constraints ?? {}),
          })),
        }));

        logger.error(
          `VALIDATION_FAILED ${JSON.stringify(details)}`,
        );

        return new BadRequestException({
          statusCode: 400,
          message: 'Error de validaciÃ³n en la solicitud.',
          error: 'Bad Request',
        });
      },
    }),
  );

  const swaggerConfig = new DocumentBuilder()
    .setTitle('SGAF API')
    .setDescription(
      'API del Sistema de GestiÃ³n AcadÃ©mica y Financiera.',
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
    throw new Error('La variable PORT no tiene un valor vÃ¡lido.');
  }

  await app.listen(port);
}

bootstrap();

