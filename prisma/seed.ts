// Carga variables de entorno desde el archivo .env
import 'dotenv/config';
// Librería para hashear contraseñas (bcrypt con 12 rounds)
import * as bcrypt from 'bcrypt';
// Adaptador de Prisma para PostgreSQL (nuevo driver-based client)
import { PrismaPg } from '@prisma/adapter-pg';
// Cliente Prisma generado en la ruta especificada en schema.prisma
import { PrismaClient } from '../src/generated/prisma/client';

async function main() {
  // === LECTURA DE VARIABLES DE ENTORNO ===
  // URL de conexión a la base de datos
  const databaseUrl = process.env.DATABASE_URL;
  // Credenciales del administrador (se inyectan por .env, no se hardcodean)
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_PASSWORD;
  const adminFirstName = process.env.ADMIN_FIRST_NAME;
  const adminLastName = process.env.ADMIN_LAST_NAME;
  // Contraseña compartida para los usuarios demo (recepcionista, docente, estudiante)
  const demoPassword = process.env.DEMO_PASSWORD;

  // Validación: si falta alguna variable crítica, aborta con mensaje claro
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

  // Inicializa el adaptador de conexión y el cliente Prisma
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  const prisma = new PrismaClient({ adapter });

  try {
    // Hashea las contraseñas con cost factor 12 (equilibrio seguridad/rendimiento)
    const adminHash = await bcrypt.hash(adminPassword, 12);
    const demoHash = await bcrypt.hash(demoPassword, 12);

    // 1. ADMINISTRADOR
    // Upsert: si ya existe por email no hace nada; si no, lo crea con rol ADMIN y estado ACTIVE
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
    // Usuario demo con rol RECEPTIONIST para probar la pasarela de pagos y gestión de inscripciones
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
    // Primero crea el User base...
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

    // ...luego su perfil académico (1:1 con User)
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
    // El Tutor no tiene @unique en email, por eso se usa findFirst + create en vez de upsert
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
    // Usuario con rol STUDENT y estado ACTIVE (ya aprobado)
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

    // Perfil académico del estudiante, vinculado al tutor creado arriba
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
    // Estudiante en estado PENDING_APPROVAL para probar el flujo de aprobación por admin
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

    // Su perfil académico también se crea (aunque aún no está aprobado)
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
    // AcademicPeriod no tiene campo @unique, por eso findFirst + create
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
    // Upsert por code (único en el schema)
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
    // Group no tiene campo único simple, se busca por combinación de nombre + materia + periodo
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
    // Un horario por grupo: lunes para MAT, martes para PROG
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

    // Se iteran y se crean solo si no existen (Schedule no tiene campo único)
    for (const schedule of schedules) {
      const existing = await prisma.schedule.findFirst({
        where: schedule,
      });

      if (!existing) {
        await prisma.schedule.create({ data: schedule });
      }
    }

    // 11. INSCRIPCIONES
    // El estudiante demo se inscribe a ambos grupos
    // Se usa el compuesto único studentId_groupId como criterio de upsert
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
    // Genera la deuda por inscripción al primer grupo (se cobra una vez)
    // Se busca por enrollmentId + category para evitar duplicados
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
    // Crea una tarea demo en el grupo de Matemáticas para probar el flujo de entregas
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

    // Resumen en consola con las credenciales y datos creados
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
    // Cierra la conexión con la BD sin importar si hubo error
    await prisma.$disconnect();
  }
}

// Punto de entrada: si algo falla, imprime el error y sale con código 1
main().catch((error) => {
  console.error('Error al ejecutar el seed:', error);
  process.exit(1);
});   