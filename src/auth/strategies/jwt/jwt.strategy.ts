// Injectable: marca la clase como proveedor inyectable por NestJS (necesario para que
// el contenedor de DI pueda crearla y pasarla a otros componentes)
// UnauthorizedException: 401 → se lanza cuando la autenticación falla (token inválido,
// usuario eliminado, cuenta inactiva, etc.)
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

// ConfigService: servicio de @nestjs/config que permite leer variables de entorno
// de forma tipada y centralizada. En vez de process.env.JWT_SECRET en cada archivo,
// se inyecta una vez y se usa configService.get('JWT_SECRET') en todo el proyecto.
import { ConfigService } from '@nestjs/config';
// PassportStrategy: clase base de @nestjs/passport que convierte una clase tuya
// en una "estrategia" de Passport.js. Al extenderla con Strategy (de passport-jwt),
// Passport sabe que esta estrategia valida tokens JWT.
//
// ¿Qué es Passport.js? Es un middleware de autenticación para Node.js que
// encapsula la lógica de "¿quién es este usuario?" en estrategias reutilizables.
// Aquí la estrategia es JWT: el usuario se autentica presentando un token firmado.
import { PassportStrategy } from '@nestjs/passport';
// ExtractJwt: utilidades de passport-jwt para saber DÓNDE buscar el token en la petición.
// fromAuthHeaderAsBearerToken() → lo busca en el header:
//   Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
// (Es el formato estándar OAuth2 para tokens)
//
// Strategy: la clase base de passport-jwt que define cómo se valida un JWT:
// - ¿Dónde está el token? (jwtFromRequest)
// - ¿Se verifica la expiración? (ignoreExpiration)
// - ¿Con qué secreto se firmó? (secretOrKey)
// - ¿Qué algoritmo de firma? (algorithms)
import { ExtractJwt, Strategy } from 'passport-jwt';

// PrismaService: para consultar la BD y verificar que el usuario del token
// siga existiendo y tenga un estado válido
import { PrismaService } from '../../../prisma/prisma.service';

// Interface que define la estructura esperada del payload del JWT.
// El payload es la "parte del medio" del token (entre los dos puntos),
// que contiene los datos del usuario al momento de generar el token.
//
// Un JWT tiene 3 partes separadas por puntos:
//   eyJhbGciOi... (header) . eyJzdWIiOi... (payload) . c2FtYWZv... (firma)
//
// - sub: "subject" → el ID del usuario (convención estándar de OAuth2)
// - email: el correo del usuario al momento del login
// - role: el rol que tenía el usuario al momento del login
interface JwtPayload {
  sub: string;
  email: string;
  role: string;
}

// Estrategia de autenticación JWT.
//
// ¿Cuándo se ejecuta? Cuando JwtAuthGuard (que extiende AuthGuard('jwt'))
// recibe una petición, le dice a Passport "usa la estrategia llamada 'jwt'".
// Passport busca esta clase (registrada con el nombre 'jwt' al extender
// PassportStrategy(Strategy)) y le pasa el token para que lo valide.
//
// Flujo completo:
// 1. Petición llega con header: Authorization: Bearer <token>
// 2. JwtAuthGuard → AuthGuard('jwt') → Passport → JwtStrategy
// 3. passport-jwt extrae el token (jwtFromRequest) y lo verifica:
//    - ¿Está firmado con el secreto correcto? (secretOrKey)
//    - ¿No expiró? (ignoreExpiration: false)
//    - ¿Usa el algoritmo esperado? (algorithms: HS256)
// 4. Si la firma es válida, Passport llama a validate(payload) ← ESTE MÉTODO
// 5. validate() hace verificaciones adicionales contra la BD
// 6. Si todo pasa, el objeto retornado se asigna a request.user
// 7. El handler del controller puede acceder a request.user
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    // Se inyecta PrismaService para consultar la BD en validate()
    private readonly prisma: PrismaService,
    // ConfigService se usa solo en el constructor (para leer el secreto),
    // por eso no se guarda con "private readonly"
    configService: ConfigService,
  ) {
    // Lee el secreto de firma desde las variables de entorno (.env)
    // Este secreto se usa para firmar los tokens al hacer login
    // y para verificarlos en cada petición
    const secret = configService.get<string>('JWT_SECRET');

    // Validación al arrancar la app: si el secreto no existe o es demasiado
    // corto, la app NO arranca. Es mejor fallar rápido que arrancar con
    // un JWT inseguro que cualquiera podría falsificar.
    if (!secret || secret.length < 10) {
      throw new Error(
        'JWT_SECRET no está configurada correctamente.',
      );
    }

    // super() configura la estrategia base de passport-jwt:
    super({
      // Dónde buscar el token en la petición:
      // Extrae el valor después de "Bearer " en el header Authorization.
      // Si el header no existe o no empieza con "Bearer ", el token es undefined
      // y passport-jwt responde 401 automáticamente.
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      // ignoreExpiration: false → SI verifica el campo "exp" del token.
      // Si el token expiró (aunque la firma sea válida), se rechaza con 401.
      // Esto es crítico: un token expirado no debe dar acceso.
      ignoreExpiration: false,
      // El secreto con el que se firmó el token. Debe ser EL MISMO secreto
      // que se usó en el endpoint de login para generar el token.
      // Si no coinciden, la verificación de firma falla → 401.
      secretOrKey: secret,
      // Algoritmo de firma: HS256 (HMAC con SHA-256).
      // Especificarlo explícitamente es una buena práctica de seguridad:
      // impide el "algorithm confusion attack" donde un atacante cambia
      // el header del token a "alg: none" o "RS256" para evadir la verificación.
      algorithms: ['HS256'],
    });
  }

  /**
   * Método que Passport llama DESPUÉS de verificar la firma y expiración del token.
   * Recibe el payload (los datos del usuario al momento del login) y debe:
   * 1. Validar que el payload tenga la estructura esperada
   * 2. Verificar que el usuario siga existiendo en la BD
   * 3. Verificar que su estado y rol sean consistentes
   * 4. Retornar el objeto que se asignará a request.user
   *
   * Si lanza una excepción → 401 Unauthorized (se detiene aquí, no llega al handler)
   * Si retorna un objeto → ese objeto se convierte en request.user
   */
  async validate(payload: JwtPayload) {
    // === VALIDACIÓN ESTRUCTURAL DEL PAYLOAD ===
    //
    // Aunque passport-jwt ya verificó la firma (el token no está manipulado),
    // se valida la estructura por defensa en profundidad:
    // - ¿Existe el payload? (puede ser undefined si el token está malformado)
    // - ¿sub es un string no vacío? (es el ID del usuario, crítico para la BD)
    // - ¿email es un string? (se usa en logs y respuestas)
    // - ¿role es un string? (se usa en RolesGuard)
    //
    // Si alguna de estas condiciones falla, el token tiene una estructura
    // inesperada y se rechaza.
    if (
      !payload ||
      typeof payload.sub !== 'string' ||
      !payload.sub.trim() ||
      typeof payload.email !== 'string' ||
      typeof payload.role !== 'string'
    ) {
      throw new UnauthorizedException(
        'El token contiene información inválida.',
      );
    }

    // === VERIFICACIÓN EN BASE DE DATOS ===
    //
    // Un JWT es "stateless": una vez firmado, no se puede revocar sin
    // cambiar el secreto. Por eso se verifica contra la BD en CADA petición:
    // - ¿El usuario aún existe? (pudo ser eliminado)
    // - ¿Su cuenta sigue activa? (pudo ser suspendida)
    // - ¿Su rol no cambió? (pudo ser degradado de ADMIN a STUDENT)
    const user = await this.prisma.user.findUnique({
      where: {
        id: payload.sub,  // sub = subject = ID del usuario
      },
      // select: solo trae los campos necesarios (no toda la tabla User)
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
      },
    });

    // Si el usuario fue eliminado de la BD, el token es inválido aunque
    // la firma sea correcta (el secreto no cambió, pero el usuario ya no existe)
    if (!user) {
      throw new UnauthorizedException(
        'El usuario asociado al token ya no existe.',
      );
    }

    // === VERIFICACIÓN DE ESTADO ===
    //
    // Si la cuenta fue suspendida (por deudas o administrativamente)
    // o desactivada, el token debe ser rechazado aunque no haya expirado.
    // Esto permite "revocar" el acceso sin esperar a que expire el token.
    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException(
        'La cuenta no está activa o ya no tiene acceso.',
      );
    }

    // === VERIFICACIÓN DE ROL ===
    //
    // Si el rol del usuario cambió DESPUÉS de que se generó el token
    // (ej. un admin lo degradó de TEACHER a STUDENT), el token sigue
    // diciendo "TEACHER" en el payload pero la BD dice "STUDENT".
    //
    // Se rechaza para forzar al usuario a hacer login de nuevo y obtener
    // un token con el rol actualizado. Sin esta verificación, un usuario
    // degradado seguiría teniendo permisos de TEACHER hasta que expire
    // su token (podrían ser 15 min o más).
    if (user.role !== payload.role) {
      throw new UnauthorizedException(
        'Los permisos de la cuenta han cambiado. Inicia sesión nuevamente.',
      );
    }

    // === RETORNO: lo que se asigna a request.user ===
    //
    // Este objeto es lo que el controller y los guards ven como request.user.
    // Se retorna el rol de la BD (user.role) y NO el del payload (payload.role),
    // aunque en este punto son idénticos (se verificó arriba). Es una buena
    // práctica: siempre confiar en la BD como fuente de verdad.
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      status: user.status,
    };
  }
}   