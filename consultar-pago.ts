import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './src/generated/prisma/client';

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL!,
});

const prisma = new PrismaClient({ adapter });

async function main() {
  const payment = await prisma.payment.findUnique({
    where: {
      id: 'cmxj04620000463ewst29k8a1',
    },
    select: {
      id: true,
      amount: true,
      method: true,
      status: true,
      reference: true,
      createdAt: true,
    },
  });

  console.log(JSON.stringify(payment, null, 2));
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());