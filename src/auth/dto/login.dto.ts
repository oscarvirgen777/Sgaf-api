// Transform: decorador de class-transformer que modifica el valor ANTES de que
// los validadores lo reciban. Es como un "preprocesador": toma el dato crudo
// que envió el usuario, lo limpia, y luego lo pasa a la validación.
//
// Ejemplo práctico: si el usuario escribe "  Admin@Ejemplo.COM  " con espacios
// y mayúsculas, este Transform lo convierte a "admin@ejemplo.com" antes de
// validar. Así la búsqueda en la BD siempre es consistente.
import { Transform } from 'class-transformer';
// Validadores de class-validator:
// - IsEmail:    verifica que el string tenga formato de email válido (usuario@dominio.tld)
// - IsNotEmpty: verifica que el string no esté vacío ("" o "   " fallan)
// - IsString:   verifica que el valor sea de tipo texto (no un número, null, objeto, etc.)
// - MaxLength:  limita la cantidad máxima de caracteres
// - MinLength:  limita la cantidad mínima de caracteres
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

// DTO (Data Transfer Object) para el endpoint de login (POST /auth/login).
// Define qué campos debe tener el body JSON y qué reglas deben cumplir.
// Si algún campo no pasa la validación, el ValidationPipe global de NestJS
// responde 400 Bad Request automáticamente sin llegar al controller.
export class LoginDto {
  // Email del usuario para iniciar sesión
  //
  // El Transform hace dos cosas en cadena:
  // 1. trim() → elimina espacios al inicio y fin ("  user@x.com " → "user@x.com")
  // 2. toLowerCase() → convierte a minúsculas ("User@X.COM" → "user@x.com")
  //
  // ¿Por qué? Porque en la base de datos el email se guarda en minúsculas,
  // y sin esta normalización "Admin@Ejemplo.com" no encontraría a "admin@ejemplo.com".
  // Es una decisión de diseño: el email se trata como case-insensitive.
  //
  // El "typeof value === 'string' ? ... : value" es una guard clause:
  // si por alguna razón el valor no es string (ej. el usuario envía un número),
  // se deja pasar tal cual y @IsEmail() será el que lo rechace con error claro.
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value.trim().toLowerCase()
      : value,
  )
  // Verifica que tenga formato de email válido: algo@algo.algo
  // Acepta: "usuario@dominio.com", "nombre.apellido@empresa.org.mx"
  // Rechaza: "usuario@", "@dominio.com", "usuario dominio.com" (espacio)
  @IsEmail()
  // 254 es el límite máximo de longitud para un email según el RFC 5321.
  // Es un estándar de la industria, no un número arbitrario.
  @MaxLength(254)
  email: string;

  // Contraseña del usuario
  //
  // Nota: a diferencia del email, NO se aplica Transform aquí.
  // La contraseña es sensible a mayúsculas/minúsculas y espacios:
  // "MiPass123 " (con espacio al final) es diferente a "MiPass123".
  // Si se hiciera trim() aquí, un usuario que realmente tenga espacios
  // en su contraseña no podría iniciar sesión.
  @IsString()
  // No puede ser vacío: "" o "   " (solo espacios) son inválidos
  @IsNotEmpty()
  // Mínimo 8 caracteres. Esto es una validación de formato en el DTO;
  // la política real de contraseñas (mAYÚSCULAS, nÚMEROS, etc.)
  // se aplica en el momento de registro, no en login.
  // Aquí solo se verifica que el usuario no intente login con una
  // contraseña obvia (1-2 caracteres) que probablemente sea un error.
  @MinLength(8)
  password: string;
}   