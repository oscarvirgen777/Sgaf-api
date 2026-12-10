
import 'dotenv/config';
import * as bcrypt from 'bcrypt';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const adminFirstName = process.env.ADMIN_FIRST_NAME;
  const adminLastName = process.env.ADMIN_LAST_NAME;
  const demoPassword = process.env.DEMO_PASSWORD;

  if (
    !databaseUrl ||
    !adminEmail ||
    !adminPassword ||
    !adminFirstName ||
    !adminLastName ||
    !demoPassword
  ) {
    throw new Error(
      'Faltan variables de entorno. Revisa DATABASE_URL, ADMIN_* y DEMO_PASSWORD.',
    );
  }

  const adapter = new PrismaPg({ connectionString: databaseUrl });
  const prisma = new PrismaClient({ adapter });

  try {
    const adminHash = await bcrypt.hash(adminPassword, 12);
    const demoHash = await bcrypt.hash(demoPassword, 12);

    // 1. ADMINISTRADOR
    const admin = await prisma.user.upsert({
      where: { email: adminEmail },
      update: {},
      create: {
        email: adminEmail,
        passwordHash: adminHash,
        firstName: adminFirstName,
        lastName: adminLastName,
        role: 'ADMIN',
        status: 'ACTIVE',
      },
    });

    // 2. RECEPCIONISTA
    const receptionist = await prisma.user.upsert({
      where: { email: 'recepcion@sgaf.example.com' },
      update: {},
      create: {
        email: 'recepcion@sgaf.example.com',
        passwordHash: demoHash,
        firstName: 'María',
        lastName: 'Recepción',
        role: 'RECEPTIONIST',
        status: 'ACTIVE',
      },
    });

    // 3. DOCENTE
    const teacherUser = await prisma.user.upsert({
      where: { email: 'docente@sgaf.example.com' },
      update: {},
      create: {
        email: 'docente@sgaf.example.com',
        passwordHash: demoHash,
        firstName: 'Carlos',
        lastName: 'Docente',
        role: 'TEACHER',
        status: 'ACTIVE',
      },
    });

    const teacher = await prisma.teacher.upsert({
      where: { userId: teacherUser.id },
      update: {},
      create: {
        userId: teacherUser.id,
        specialty: 'Matemáticas',
        hireDate: new Date('2025-01-15T00:00:00.000Z'),
      },
    });

    // 4. TUTOR
    let tutor = await prisma.tutor.findFirst({
      where: { email: 'tutor@sgaf.example.com' },
    });

    if (!tutor) {
      tutor = await prisma.tutor.create({
        data: {
          firstName: 'Roberto',
          lastName: 'Tutor',
          email: 'tutor@sgaf.example.com',
          phone: '6440000000',
        },
      });
    }

    // 5. ESTUDIANTE ACTIVO
    const studentUser = await prisma.user.upsert({
      where: { email: 'estudiante@sgaf.example.com' },
      update: {},
      create: {
        email: 'estudiante@sgaf.example.com',
        passwordHash: demoHash,
        firstName: 'Ana',
        lastName: 'Estudiante',
        phone: '6440000001',
        role: 'STUDENT',
        status: 'ACTIVE',
      },
    });

    const student = await prisma.student.upsert({
      where: { userId: studentUser.id },
      update: {},
      create: {
        userId: studentUser.id,
        tutorId: tutor.id,
        enrollmentCode: 'SGAF-DEMO-001',
      },
    });

    // 6. SOLICITANTE PENDIENTE
    const pendingUser = await prisma.user.upsert({
      where: { email: 'pendiente@sgaf.example.com' },
      update: {},
      create: {
        email: 'pendiente@sgaf.example.com',
        passwordHash: demoHash,
        firstName: 'Pedro',
        lastName: 'Solicitante',
        phone: '6440000002',
        role: 'STUDENT',
        status: 'PENDING_APPROVAL',
      },
    });

    await prisma.student.upsert({
      where: { userId: pendingUser.id },
      update: {},
      create: {
        userId: pendingUser.id,
        tutorId: tutor.id,
        enrollmentCode: 'SGAF-DEMO-002',
      },
    });

    // 7. PERIODO ACADÉMICO
    let period = await prisma.academicPeriod.findFirst({
      where: { name: 'Periodo Demo 2026-2027' },
    });

    if (!period) {
      period = await prisma.academicPeriod.create({
        data: {
          name: 'Periodo Demo 2026-2027',
          startDate: new Date('2026-08-01T00:00:00.000Z'),
          endDate: new Date('2027-06-30T00:00:00.000Z'),
          maxCredits: 30,
        },
      });
    }

    // 8. MATERIAS
    const subject1 = await prisma.subject.upsert({
      where: { code: 'MAT-DEMO-01' },
      update: {},
      create: {
        code: 'MAT-DEMO-01',
        name: 'Matemáticas I',
        description: 'Fundamentos de matemáticas.',
        credits: 6,
        enrollmentCost: 2000,
        monthlyCost: 1200,
      },
    });

    const subject2 = await prisma.subject.upsert({
      where: { code: 'PROG-DEMO-01' },
      update: {},
      create: {
        code: 'PROG-DEMO-01',
        name: 'Introducción a la Programación',
        description: 'Fundamentos de programación.',
        credits: 3,
        enrollmentCost: 2000,
        monthlyCost: 1400,
      },
    });

    // 9. GRUPOS
    let group1 = await prisma.group.findFirst({
      where: {
        name: 'MAT-101 Demo',
        subjectId: subject1.id,
        academicPeriodId: period.id,
      },
    });

    if (!group1) {
      group1 = await prisma.group.create({
        data: {
          name: 'MAT-101 Demo',
          capacity: 25,
          subjectId: subject1.id,
          teacherId: teacher.id,
          academicPeriodId: period.id,
        },
      });
    }

    let group2 = await prisma.group.findFirst({
      where: {
        name: 'PROG-101 Demo',
        subjectId: subject2.id,
        academicPeriodId: period.id,
      },
    });

    if (!group2) {
      group2 = await prisma.group.create({
        data: {
          name: 'PROG-101 Demo',
          capacity: 25,
          subjectId: subject2.id,
          teacherId: teacher.id,
          academicPeriodId: period.id,
        },
      });
    }

    // 10. HORARIOS
    const schedules = [
      {
        groupId: group1.id,
        day: 'MONDAY' as const,
        startTime: '08:00',
        endTime: '09:30',
      },
      {
        groupId: group2.id,
        day: 'TUESDAY' as const,
        startTime: '10:00',
        endTime: '11:30',
      },
    ];

    for (const schedule of schedules) {
      const existing = await prisma.schedule.findFirst({
        where: schedule,
      });

      if (!existing) {
        await prisma.schedule.create({ data: schedule });
      }
    }

    // 11. INSCRIPCIONES
    const enrollment1 = await prisma.enrollment.upsert({
      where: {
        studentId_groupId: {
          studentId: student.id,
          groupId: group1.id,
        },
      },
      update: {},
      create: {
        studentId: student.id,
        groupId: group1.id,
        status: 'ACTIVE',
      },
    });

    await prisma.enrollment.upsert({
      where: {
        studentId_groupId: {
          studentId: student.id,
          groupId: group2.id,
        },
      },
      update: {},
      create: {
        studentId: student.id,
        groupId: group2.id,
        status: 'ACTIVE',
      },
    });

    // 12. OBLIGACIÓN DE INSCRIPCIÓN
    let enrollmentObligation = await prisma.obligation.findFirst({
      where: {
        enrollmentId: enrollment1.id,
        category: 'ENROLLMENT',
      },
    });

    if (!enrollmentObligation) {
      enrollmentObligation = await prisma.obligation.create({
        data: {
          studentId: student.id,
          enrollmentId: enrollment1.id,
          category: 'ENROLLMENT',
          description: 'Pago de inscripción - Matemáticas I',
          amount: 2000,
          dueDate: new Date('2027-01-10T00:00:00.000Z'),
          status: 'PENDING',
        },
      });
    }

    // 13. ACTIVIDAD
    const assignment = await prisma.assignment.findFirst({
      where: {
        groupId: group1.id,
        title: 'Actividad demo - Matemáticas',
      },
    });

    if (!assignment) {
      await prisma.assignment.create({
        data: {
          groupId: group1.id,
          title: 'Actividad demo - Matemáticas',
          instructions:
            'Resolver los ejercicios de operaciones algebraicas y explicar el procedimiento.',
          dueDate: new Date('2027-01-20T23:59:00.000Z'),
        },
      });
    }

    console.log('======================================');
    console.log('SEED SGAF COMPLETADO');
    console.log('======================================');
    console.log('Administrador:', admin.email);
    console.log('Recepcionista:', receptionist.email);
    console.log('Docente:', teacherUser.email);
    console.log('Estudiante activo:', studentUser.email);
    console.log('Solicitante pendiente:', pendingUser.email);
    console.log('Periodo:', period.name);
    console.log('Grupos:', group1.name, 'y', group2.name);
    console.log('======================================');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Error al ejecutar el seed:', error);
  process.exit(1);
});
