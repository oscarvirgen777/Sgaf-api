import 'dotenv/config';
import * as bcrypt from 'bcrypt';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  const firstName = process.env.ADMIN_FIRST_NAME;
  const lastName = process.env.ADMIN_LAST_NAME;

  if (!databaseUrl || !email || !password || !firstName || !lastName) {
    throw new Error(
      'Faltan variables de entorno para crear el administrador.',
    );
  }

  const adapter = new PrismaPg({
    connectionString: databaseUrl,
  });

  const prisma = new PrismaClient({ adapter });

  try {
    const passwordHash = await bcrypt.hash(password, 12);

    const admin = await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        email,
        passwordHash,
        firstName,
        lastName,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });

    console.log('Administrador inicial preparado:', admin.email);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Error al crear el administrador:', error);
  process.exit(1);
});
