// CanActivate: interfaz que debe implementar cualquier guard personalizado de NestJS.
// Al implementarla, tu clase se convierte en un "portero" que NestJS ejecuta
// automáticamente antes del handler. Devolver true = dejar pasar; lanzar excepción = bloquear.
//
// Nota: a diferencia de RolesGuard (que retorna boolean), este guard puede
// lanzar UnauthorizedException directamente. NestJS captura la excepción y
// la convierte en la respuesta HTTP correspondiente (401).
//
// ExecutionContext: representa el contexto de la petición actual. Permite
// acceder al request (headers, body, params) y al response.
//
// Injectable: marca la clase como proveedor inyectable por NestJS
//
// UnauthorizedException: 401 → se lanza cuando la autenticación/autorización falla.
// Se usa en vez de retornar false porque permite dar un MENSAJE ESPECÍFICO
// al cliente sobre por qué se rechazó (vs. un 401 genérico).
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

// AuthService: se inyecta para usar el método validateRegistrationPaymentToken(),
// que verifica el token temporal de pago de inscripción (firma, expiración,
// propósito, y estado del usuario en la BD).
import { AuthService } from '../../auth/auth.service';
// PrismaService: para buscar la obligación de inscripción pendiente del estudiante.
import { PrismaService } from '../../prisma/prisma.service';

// Guard personalizado para el flujo de PAGO DE INSCRIPCIÓN.
//
// ¿Por qué un guard separado y no reutilizar JwtAuthGuard?
//
// El flujo de pago de inscripción es ESPECÍFICO:
// - Solo lo usa un estudiante en estado PENDING_APPROVAL
// - El token tiene un "purpose" diferente (REGISTRATION_PAYMENT)
// - El token expira en 30 minutos (no 1 hora como el de login)
// - No se puede usar el flujo normal de login (la cuenta no está ACTIVE)
//
// Este guard encapsula TODA la lógica de validación específica de este flujo:
// 1. Verificar que el header Authorization exista y tenga formato Bearer
// 2. Validar el token temporal (firma, expiración, purpose, estado del usuario)
// 3. Verificar que exista una obligación de inscripción pendiente
// 4. Inyectar los datos necesarios en request para que el handler los use
//
// Se aplica en el controlador de pagos con:
//   @UseGuards(RegistrationPaymentGuard)
//   @Post('registration')
//   async createRegistrationPayment(@Req() req) { ... }
//
// Después de que este guard pasa, el handler puede acceder a:
//   req.registrationPayment = { userId, studentId, obligationId }
// Sin necesidad de re-validar nada.
@Injectable()
export class RegistrationPaymentGuard implements CanActivate {
  constructor(
    // Para validar el token temporal (valida firma, expiración, purpose,
    // y que el usuario siga en PENDING_APPROVAL)
    private readonly authService: AuthService,
    // Para buscar la obligación de inscripción pendiente
    private readonly prisma: PrismaService,
  ) {}

  // Método que NestJS invoca automáticamente antes de ejecutar el handler.
  //
  // A diferencia de RolesGuard (que retorna boolean), este guard:
  // - Lanza UnauthorizedException con mensajes específicos si algo falla
  // - Retorna true solo si TODAS las verificaciones pasan
  // - Inyecta datos en request para que el handler los use
  async canActivate(
    context: ExecutionContext,
  ): Promise<boolean> {
    // Obtiene el objeto HTTP request de la petición actual
    const request = context.switchToHttp().getRequest();

    // === PASO 1: Verificar que el header Authorization exista ===
    //
    // El header debe tener el formato: "Authorization: Bearer <token>"
    // Si no existe el header, no hay token → 401
    const authorization =
      request.headers.authorization;

    if (!authorization) {
      throw new UnauthorizedException(
        'Se requiere autorización para realizar el pago.',
      );
    }

    // === PASO 2: Validar el formato del header ===
    //
    // Se divide el header por espacios:
    //   "Bearer eyJhbGciOi..." → ["Bearer", "eyJhbGciOi..."]
    //
    // Validaciones:
    // - scheme === 'Bearer': el esquema debe ser exactamente "Bearer"
    //   (no "bearer", no "TOKEN", no "Basic")
    // - token existe: no puede ser undefined (ej. "Bearer " sin token)
    // - extra.length === 0: no debe haber espacios adicionales
    //   (ej. "Bearer token extra" sería inválido)
    //
    // Esto es más estricto que lo que hace passport-jwt (que solo busca
    // "Bearer " al inicio). Aquí se valida el formato completo para
    // dar un error claro si el frontend arma mal el header.
    const [scheme, token, ...extra] =
      authorization.split(' ');

    if (
      scheme !== 'Bearer' ||
      !token ||
      extra.length > 0
    ) {
      throw new UnauthorizedException(
        'Formato de autorización inválido.',
      );
    }

    // === PASO 3: Validar el token temporal ===
    //
    // Llama a AuthService.validateRegistrationPaymentToken() que internamente:
    // 1. Verifica la firma del token (JWT_SECRET + HS256)
    // 2. Verifica que no haya expirado (30 minutos)
    // 3. Verifica que el claim "purpose" sea 'REGISTRATION_PAYMENT'
    // 4. Busca al usuario en la BD y verifica:
    //    - Que exista
    //    - Que su rol sea STUDENT
    //    - Que su estado sea PENDING_APPROVAL
    //    - Que tenga un perfil de Student
    //
    // Si algo falla, lanza UnauthorizedException con un mensaje específico.
    // Si pasa, retorna: { id, email, role, status, studentId }
    const user =
      await this.authService.validateRegistrationPaymentToken(
        token,
      );

    // === PASO 4: Verificar que exista una obligación de inscripción pendiente ===
    //
    // Aunque el token sea válido, se verifica que el estudiante tenga
    // una obligación de inscripción (category: 'ENROLLMENT') en estado
    // PENDING o OVERDUE.
    //
    // ¿Por qué esta verificación aquí y no en el handler?
    // Porque es parte de la AUTORIZACIÓN: "¿puede este usuario hacer
    // este pago AHORA?" Si no hay obligación pendiente, no hay nada
    // que pagar y el guard debe bloquear.
    //
    // ¿Por qué PENDING Y OVERDUE?
    // - PENDING: la obligación se generó al registrarse y aún no vence
    // - OVERDUE: la obligación ya venció pero el estudiante aún puede pagarla
    // - PAID: ya se pagó → no se puede pagar de nuevo (se bloquea)
    const obligation =
      await this.prisma.obligation.findFirst({
        where: {
          studentId: user.studentId,
          category: 'ENROLLMENT',  // Solo obligaciones de inscripción
          status: {
            in: ['PENDING', 'OVERDUE'],  // Pendientes o vencidas (pagables)
          },
        },
        select: {
          id: true,      // Para inyectar en request
          amount: true,  // Para que el handler sepa el monto a cobrar
          status: true,  // Para logging/auditoría
        },
      });

    if (!obligation) {
      // Si no hay obligación pendiente, el pago no tiene sentido.
      // Esto puede pasar si:
      // - El admin ya procesó la inscripción manualmente
      // - La obligación ya fue pagada (status = PAID)
      // - Hubo un error de datos (no se generó la obligación al registrarse)
      throw new UnauthorizedException(
        'No existe una obligación de inscripción pendiente de pago.',
      );
    }

    // === PASO 5: Inyectar datos en request ===
    //
    // Se agrega un objeto personalizado (registrationPayment) al request
    // para que el handler del controller pueda acceder a los datos sin
    // re-ejecutar las validaciones.
    //
    // El handler hará algo como:
    //   @UseGuards(RegistrationPaymentGuard)
    //   @Post('registration')
    //   async createRegistrationPayment(@Req() req) {
    //     const { userId, studentId, obligationId } = req.registrationPayment;
    //     // ... crea la transacción en la pasarela
    //   }
    //
    // Esto es un patrón común en guards personalizados: el guard valida
    // y "prepara" el request, el handler solo ejecuta la lógica de negocio.
    request.registrationPayment = {
      userId: user.id,           // ID del usuario (para audit)
      studentId: user.studentId, // ID del estudiante (para vincular el pago)
      obligationId: obligation.id,  // ID de la obligación a pagar
    };

    // Si llegamos aquí, todas las verificaciones pasaron.
    // El handler se ejecutará con request.registrationPayment disponible.
    return true;
  }
}   