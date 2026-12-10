import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

import { PrismaService } from './prisma/prisma.service';

@Injectable()
export class AppService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  async getHello() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;

      return {
        message: 'SGAF API funcionando correctamente.',
        status: 'ok',
        database: 'connected',
      };
    } catch {
      throw new ServiceUnavailableException({
        message: 'El servicio de base de datos no está disponible.',
        status: 'error',
      });
    }
  }
}
