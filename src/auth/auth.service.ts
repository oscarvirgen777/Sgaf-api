// Injectable: marca la clase como proveedor inyectable por NestJS (necesario para que
// el contenedor de DI pueda crearla y pasarla a controladores u otros servicios)
// UnauthorizedException: 401 → se lanza cuando la autenticación falla.
// Es intencionalmente genérico ("Correo o contraseña incorrectos") para NO revelar
// si el error fue por email inexistente o por password incorrecto.
// Si se dijeran cosas como "El email no existe" vs "La contraseña es incorrecta",
// un atacante podría enumerar emails válidos del sistema.
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
// JwtService: servicio interno de @nestjs/jwt que proporciona .signAsync()
// para generar tokens firmados. Se configuró en AuthModule con el secreto
// y las opciones de expiración (3600s, HS256).
import { JwtService } from '@nestjs/jwt';
// bcrypt: librería de hashing de contraseñas. .compare() verifica si un
// password en texto plano coincide con el hash almacenado en la BD.
// Nunca se almacena el password en claro; solo su hash.
import * as bcrypt from 'bcrypt';

// PrismaService: acceso a la base de datos
import { PrismaService } from '../prisma/prisma.service';
// DTO de login: ya viene validado (email normalizado + password mínimo 8 chars)
import { LoginDto } from './dto/login.dto';

// Servicio con la lógica de negocio de autenticación:
// - login: verifica credenciales y genera un JWT de acceso
// - createRegistrationPaymentToken: genera un token temporal para pago de inscripción
// - validateRegistrationPaymentToken: valida ese token temporal antes de procesar el pago
@Injectable()
export class AuthService {
  constructor(
    // Prisma para consultar la BD (usuarios, estudiantes)
    private readonly prisma: PrismaService,
    // JwtService para firmar y verificar tokens
    private readonly jwtService: JwtService,
  ) {}

  /**
   * Proceso de login: verifica credenciales y retorna un JWT de acceso.
   *
   * Flujo:
   * 1. Normaliza el email (trim + lowercase)
   * 2. Busca el usuario en la BD
   * 3. Compara el password con el hash almacenado (bcrypt)
   * 4. Verifica que la cuenta esté activa
   * 5. Genera y retorna el JWT con los datos del usuario
   */
  async login(dto: LoginDto) {
    // Normaliza el email: elimina espacios sobrantes y convierte a minúsculas.
    // Esto es redundante con el @Transform del DTO (que ya lo hace), pero es
    // "defensa en profundidad": si alguien reutiliza este servicio sin el DTO,
    // la normalización sigue aplicando.
    const email = dto.email.trim().toLowerCase();

    // Busca el usuario por su email (campo @unique en el schema)
    const user = await this.prisma.user.findUnique({
      where: {
        email,
      },
    });

    // Si no existe el usuario, se lanza el MISMO mensaje que si la contraseña
    // es incorrecta. Esto previene "user enumeration": un atacante no puede
    // saber qué emails están registrados en el sistema.
    if (!user) {
      throw new UnauthorizedException(
        'Correo o contraseña incorrectos.',
      );
    }

    // bcrypt.compare() toma el password en texto plano (lo que el usuario
    // escribió en el formulario) y lo compara contra el hash almacenado.
    // Internamente:
    // 1. Extrae el "salt" (sal) del hash (los primeros 22 caracteres)
    // 2. Hashea el password con ese mismo salt
    // 3. Compara el resultado con el hash original
    //
    // Es un proceso asíncrono y deliberadamente lento (~100ms con 12 rounds)
    // para dificultar ataques de fuerza bruta.
    const passwordIsValid = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );

    // Si el password no coincide, mismo mensaje genérico (no revela que
    // el email existe, solo que las credenciales son incorrectas)
    if (!passwordIsValid) {
      throw new UnauthorizedException(
        'Correo o contraseña incorrectos.',
      );
    }

    // === VERIFICACIÓN DE ESTADO DE LA CUENTA ===
    //
    // Aunque las credenciales sean correctas, la cuenta puede no tener acceso.
    // Se usa un mapa (Record) para dar un mensaje específico según el estado,
    // lo que ayuda al usuario a saber qué hacer para resolver el problema.
    //
    // Nota: aquí SÍ se revela el estado específico (a diferencia del mensaje
    // de credenciales) porque el usuario YA se autenticó correctamente
    // (password válido). No hay riesgo de enumeración.
    if (user.status !== 'ACTIVE') {
      // Mapa de mensajes por estado. Cada estado tiene una explicación
      // clara de qué pasó y qué debe hacer el usuario.
      const messages: Record<string, string> = {
        PENDING_APPROVAL:
          'Tu cuenta está pendiente de aprobación.',
        // El estudiante se registró pero un admin aún no lo aprueba.
        // Debe esperar o contactar a la institución.

        SUSPENDED_FOR_DEBT:
          'Tu cuenta está suspendida por adeudos vencidos. Regulariza tus pagos para recuperar el acceso.',
        // El sistema suspendió automáticamente la cuenta por deudas vencidas.
        // El usuario puede resolverlo pagando.

        SUSPENDED_ADMINISTRATIVE:
          'Tu cuenta está suspendida por una decisión administrativa. Contacta con la administración escolar.',
        // Un admin suspendió manualmente la cuenta (ej. conducta, fraude).
        // No se puede resolver solo pagando; requiere intervención humana.

        INACTIVE:
          'Tu cuenta está inactiva.',
        // El usuario (o un admin) desactivó la cuenta voluntariamente.
      };

      // ?? (nullish coalescing): si el status no está en el mapa
      // (no debería pasar, pero por si se agrega un nuevo enum),
      // se usa un mensaje genérico de fallback.
      throw new UnauthorizedException(
        messages[user.status] ??
          'Tu cuenta no tiene acceso al sistema.',
      );
    }

    // === GENERACIÓN DEL JWT ===
    //
    // El payload contiene los datos mínimos necesarios para la autenticación:
    // - sub: el ID del usuario (convención estándar de OAuth2/JWT)
    // - email: se usa en logs y respuestas
    // - role: se usa en RolesGuard para verificar permisos
    //
    // NO se incluye el password, ni datos sensibles, ni el status
    // (el status se verifica contra la BD en cada petición por JwtStrategy).
    const payload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };

    // Firma el token con el secreto configurado en AuthModule (JWT_SECRET).
    // signAsync usa las opciones por defecto del módulo:
    // - expiresIn: 3600 (1 hora)
    // - algorithm: HS256
    //
    // El resultado es una string de 3 partes: header.payload.firma
    const accessToken = await this.jwtService.signAsync(
      payload,
    );

    // === RESPUESTA AL CLIENTE ===
    //
    // Se retorna:
    // - accessToken: el token que el cliente guardará y enviará en
    //   el header "Authorization: Bearer <token>" en peticiones futuras
    // - tokenType: "Bearer" (estándar OAuth2, el cliente lo usa para
    //   armar el header correctamente)
    // - expiresIn: 3600 (segundos). El cliente puede usar esto para
    //   saber cuándo refrescar o pedir un nuevo login.
    // - user: datos básicos del usuario para que el frontend muestre
    //   el nombre, rol, etc. sin hacer una petición extra.
    return {
      message: 'Inicio de sesión exitoso.',
      accessToken,
      tokenType: 'Bearer',
      expiresIn: 3600,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        status: user.status,
      },
    };
  }

  /**
   * Genera un token temporal exclusivo para pagar
   * la obligación inicial de inscripción.
   *
   * ¿Por qué un token separado y no el token de login normal?
   *
   * El flujo de inscripción es especial: el estudiante se registra
   * (status = PENDING_APPROVAL) pero AÚN NO puede hacer login normal
   * (el endpoint /auth/login rechaza cuentas no activas). Sin embargo,
   * necesita poder pagar la inscripción para que el admin lo apruebe.
   *
   * Solución: se genera un token temporal con un "purpose" (propósito)
   * específico que solo permite ejecutar la pasarela de pago. Este token:
   * - Expira en 30 minutos (1800s) → ventana de tiempo limitada
   * - Tiene un claim "purpose" que lo distingue del token de acceso normal
   * - Solo es válido mientras el usuario siga en PENDING_APPROVAL
   *
   * Esto es más seguro que permitir el login normal con una cuenta
   * pendiente: el token no da acceso a NINGÚN otro endpoint.
   */
  async createRegistrationPaymentToken(userId: string) {
    // Busca el usuario con su perfil de estudiante
    const user = await this.prisma.user.findUnique({
      where: {
        id: userId,
      },
      select: {
        id: true,
        role: true,
        status: true,
        // Incluye la relación con Student para verificar que tenga perfil
        student: {
          select: {
            id: true,
          },
        },
      },
    });

    // Validaciones estrictas: el token solo se genera si TODAS se cumplen:
    // - El usuario existe
    // - Su rol es STUDENT (no un admin ni un teacher intentando pagar)
    // - Su estado es PENDING_APPROVAL (si ya fue aprobado, no necesita este flujo)
    // - Tiene un perfil de Student (relación 1:1 con User)
    //
    // Si alguna falla, se rechaza. El mensaje es genérico para no revelar
    // por qué motivo específico se rechazó.
    if (
      !user ||
      user.role !== 'STUDENT' ||
      user.status !== 'PENDING_APPROVAL' ||
      !user.student
    ) {
      throw new UnauthorizedException(
        'No se puede generar autorización para este registro.',
      );
    }

    // Genera el token temporal con opciones PERSONALIZADAS:
    // - sub: ID del usuario (para identificar a quién pertenece)
    // - purpose: 'REGISTRATION_PAYMENT' → claim personalizado que marca
    //   el propósito del token. Esto permite en validateRegistrationPaymentToken
    //   verificar que el token fue creado para ESTE propósito específico.
    //   Un token de login normal no tiene este claim, así que no podría
    //   usarse para pagar.
    //
    // Opciones de firma:
    // - expiresIn: 1800 → 30 minutos (mucho menos que los 3600s del login).
    //   Es una ventana corta porque solo se necesita tiempo suficiente
    //   para completar el pago en la pasarela.
    // - algorithm: 'HS256' → se especifica explícitamente (aunque es el
    //   default del módulo) para dejar claro que este token usa el mismo
    //   algoritmo y secreto que los tokens normales.
    const accessToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        purpose: 'REGISTRATION_PAYMENT',
      },
      {
        expiresIn: 1800,
        algorithm: 'HS256',
      },
    );

    // Se retorna el token con metadatos para que el frontend sepa
    // cómo usarlo y cuándo expira
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: 1800,  // 30 minutos
    };
  }

  /**
   * Valida el token temporal y comprueba que
   * el estudiante todavía esté pendiente de aprobación.
   *
   * Se llama ANTES de procesar el pago en la pasarela.
   * Si el token es inválido, expirado, o el usuario ya cambió de estado,
   * el pago se rechaza.
   *
   * Doble verificación (token + BD):
   * - El token puede ser válido (firma correcta, no expirado) pero el
   *   usuario pudo ser aprobado manualmente mientras tanto.
   * - Si ya fue aprobado, no necesita pagar más → se rechaza.
   */
  async validateRegistrationPaymentToken(token: string) {
    // Se declara con un tipo explícito que permite campos opcionales
    // (sub y purpose pueden no existir si el token está malformado)
    let payload: {
      sub?: string;
      purpose?: string;
    };

    try {
      // verifyAsync: verifica la firma y la expiración del token.
      // - Si la firma no coincide con JWT_SECRET → lanza error
      // - Si el token expiró (passaron más de 30 min) → lanza error
      // - Si el formato es inválido → lanza error
      //
      // algorithms: ['HS256'] se especifica explícitamente como medida
      // de seguridad contra "algorithm confusion attacks" (donde un
      // atacante modifica el header del token para usar "alg: none").
      payload = await this.jwtService.verifyAsync(token, {
        algorithms: ['HS256'],
      });
    } catch {
      // Si verifyAsync lanza CUALQUIER error (token expirado, firma inválida,
      // formato corrupto), se responde con un mensaje genérico.
      // No se revela el motivo específico (¿expiró? ¿firma inválida?)
      // porque eso podría ayudar a un atacante a entender el sistema.
      throw new UnauthorizedException(
        'La autorización de pago es inválida o ha expirado.',
      );
    }

    // === VERIFICACIÓN DEL PROPÓSITO ===
    //
    // Aunque la firma sea válida y el token no haya expirado, se verifica
    // que fue creado CON ESTE PROPÓSITO específico. Esto impide que:
    // - Un token de login normal (que no tiene "purpose") se use para pagar
    // - Un token con un "purpose" diferente (si en el futuro se agregan)
    //   se use para este flujo
    if (
      payload.purpose !== 'REGISTRATION_PAYMENT' ||
      typeof payload.sub !== 'string'
    ) {
      throw new UnauthorizedException(
        'El token no está autorizado para realizar pagos de inscripción.',
      );
    }

    // === VERIFICACIÓN EN BASE DE DATOS ===
    //
    // El token dice "este usuario puede pagar" al momento de generarse,
    // pero entre la generación y la validación pueden haber pasado cosas:
    // - Un admin aprobó manualmente al estudiante (ya no es PENDING_APPROVAL)
    // - El estudiante fue eliminado
    // - El rol cambió
    //
    // Por eso se re-verifica contra la BD en tiempo real.
    const user = await this.prisma.user.findUnique({
      where: {
        id: payload.sub,
      },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        student: {
          select: {
            id: true,
          },
        },
      },
    });

    // Mismas condiciones que en createRegistrationPaymentToken:
    // si el usuario ya no cumple los requisitos, el pago se rechaza.
    // Esto es crítico: si el admin ya aprobó al estudiante manualmente,
    // no debería poder (ni necesitar) pagar de nuevo.
    if (
      !user ||
      user.role !== 'STUDENT' ||
      user.status !== 'PENDING_APPROVAL' ||
      !user.student
    ) {
      throw new UnauthorizedException(
        'La cuenta ya no está autorizada para este proceso.',
      );
    }

    // Si todo pasa, retorna los datos necesarios para que el endpoint
    // de pago procese la transacción:
    // - id: para vincular el pago al usuario
    // - email: para notificaciones
    // - role/status: para logging/auditoría
    // - studentId: para vincular la obligación de inscripción al estudiante
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
      studentId: user.student.id,
    };
  }
}   