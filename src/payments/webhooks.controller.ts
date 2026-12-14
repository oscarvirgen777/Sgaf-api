// Decoradores de NestJS para inyección de parámetros y enrutado HTTP:
// - Body:     extrae el cuerpo JSON de la petición (validado por el DTO)
// - Controller: define la ruta base de todos los endpoints de esta clase
// - HttpCode: sobrescribe el código HTTP de respuesta por defecto.
//             Por defecto, un @Post() responde 201 Created. Aquí se cambia
//             a 200 OK porque un webhook NO "crea" un recurso en sentido REST:
//             es una notificación que se procesa. El recurso (Payment) ya
//             existía; solo se actualiza su estado.
// - Logger:   servicio de logging de NestJS para auditar la recepción de webhooks
// - Post:     método HTTP POST (los webhooks siempre son POST)
import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
} from '@nestjs/common';
// Decoradores de Swagger para documentación automática:
// - ApiOperation: describe brevemente qué hace el endpoint
// - ApiResponse:  documenta las respuestas esperadas (código HTTP + descripción)
// - ApiTags:      agrupa los endpoints por sección en la documentación
//
// Nota: NO se usa @ApiBearerAuth() porque los webhooks NO requieren
// autenticación de usuario. Los envía la pasarela (MockPay), no un
// cliente autenticado. La "autenticación" del webhook se hace de forma
// diferente: verificando los datos contra la API de MockPay directamente
// (dentro de processMockPayWebhook).
import {
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';

// Servicio con la lógica de negocio de pagos (incluye processMockPayWebhook)
import { PaymentsService } from './payments.service';
// DTO que valida la estructura del payload del webhook de MockPay
import { MockPayWebhookDto } from './dto/mockpay-webhook.dto';

// Agrupa estos endpoints bajo el tag "Webhooks" en Swagger.
// Se separa del tag "Pagos" porque:
// - Los webhooks son endpoints de INTEGRACIÓN (los consume la pasarela, no el frontend)
// - No requieren autenticación de usuario
// - Tienen un contrato diferente (la pasarela define el formato, no tú)
@ApiTags('Webhooks')
// Ruta base: /webhooks
//
// Nota: NO se aplica @UseGuards(JwtAuthGuard) ni @Roles() porque:
// 1. El webhook lo envía MockPay (un servidor externo), no un usuario
// 2. No hay token JWT en la petición
// 3. La seguridad se garantiza de otra forma: verificando los datos
//    del webhook contra la API de MockPay (dentro del servicio)
//
// Esto es una excepción deliberada al patrón de "todos los endpoints
// requieren autenticación". Un webhook es una "puerta de entrada"
// externa que debe estar accesible sin JWT.
@Controller('webhooks')
export class WebhooksController {
  // Instancia del logger con el nombre de la clase como "tag".
  // En consola aparecerá como: [WebhooksController] Mensaje...
  //
  // Se usa para auditar la recepción de webhooks:
  // - Cuándo llegó la notificación
  // - Qué evento notificó (payment.succeeded / payment.failed)
  // - Si se procesó correctamente o falló
  //
  // En producción, estos logs son críticos para debugging:
  // si un estudiante dice "pagué pero no se reflejó", se buscan
  // los logs para ver si el webhook llegó y qué pasó.
  private readonly logger = new Logger(WebhooksController.name);

  // Inyección del servicio de pagos (que contiene processMockPayWebhook)
  constructor(
    private readonly paymentsService: PaymentsService,
  ) {}

  // POST /webhooks/mockpay
  //
  // Endpoint que MockPay llama cuando un pago se completa (exitoso o fallido).
  //
  // FLUJO COMPLETO:
  // 1. El estudiante paga en el checkout de MockPay
  // 2. MockPay procesa la transacción
  // 3. MockPay envía un POST a ESTE endpoint con el payload del evento
  // 4. MockPayWebhookDto valida la estructura del payload (class-validator)
  // 5. El controlador loguea la recepción y delega en el servicio
  // 6. El servicio (processMockPayWebhook):
  //    a. Consulta a MockPay la transacción (GET) para verificar
  //    b. Compara los datos del webhook contra la respuesta de MockPay
  //    c. Si todo coincide, aplica el resultado (Payment → APPROVED/REJECTED)
  // 7. El controlador loguea el resultado y retorna 200
  //
  // ¿Por qué @HttpCode(200) y no el 201 por defecto de @Post()?
  // Porque un webhook no "crea" un recurso: procesa una notificación.
  // El Payment ya existía (se creó en createMockPayCheckout). Aquí solo
  // se actualiza su estado. 200 OK es semánticamente correcto.
  //
  // Además, muchas pasarelas de pagos esperan un 2xx como confirmación
  // de que el webhook fue recibido. Si respondiera 500, MockPay
  // reintentaría el envío (potencialmente múltiples veces).
  @Post('mockpay')
  // Sobrescribe el 201 por defecto de POST a 200 OK
  @HttpCode(200)
  @ApiOperation({
    summary: 'Recibir notificaciones de MockPay',
    description:
      'Verifica la transacción directamente con MockPay antes de actualizar el pago.',
  })
  @ApiResponse({
    status: 200,
    description: 'Notificación procesada.',
  })
  @ApiResponse({
    status: 400,
    description: 'Notificación inválida.',
  })
  @ApiResponse({
    status: 409,
    description: 'La transacción no coincide con el pago registrado.',
  })
  async receiveMockPayWebhook(
    // El body se valida automáticamente contra MockPayWebhookDto
    // (gracias al ValidationPipe global de la app). Si algún campo
    // no pasa la validación, el ValidationPipe responde 400 antes
    // de que llegue aquí.
    @Body() payload: MockPayWebhookDto,
  ) {
    // === LOG DE RECEPCIÓN ===
    //
    // Se loguea INMEDIATAMENTE al recibir el webhook (antes de procesar).
    // Esto es crítico para debugging: si el proceso falla, al menos
    // se tiene evidencia de que el webhook llegó y qué contenía.
    //
    // Se loguean event y status (no el payload completo) porque:
    // - El payload puede contener datos sensibles (números de tarjeta, etc.)
    // - event y status son suficientes para identificar el tipo de notificación
    // - Si se necesita más detalle, se puede agregar logging en el servicio
    this.logger.log(
      `Notificación recibida: event=${payload.event}, status=${payload.status}`,
    );

    try {
      // Delega en el servicio que hace todo el trabajo:
      // - Verifica contra MockPay (GET)
      // - Compara los datos
      // - Actualiza Payment y Obligation
      // - Activa/reactiva al estudiante si aplica
      const result =
        await this.paymentsService.processMockPayWebhook(payload);

      // Log de éxito: el webhook se procesó sin errores
      this.logger.log(
        `Notificación procesada correctamente: event=${payload.event}`,
      );

      // Retorna el resultado del servicio (el frontend no consume esta
      // respuesta; MockPay la recibe como confirmación de 200 OK)
      return result;
    } catch (error) {
      // === LOG DE ERROR ===
      //
      // Si el procesamiento falla (datos incoherentes, MockPay no disponible,
      // etc.), se loguea el error con el mensaje específico.
      //
      // error instanceof Error ? error.message : 'Error desconocido':
      // - Si es un Error estándar (BadRequestException, etc.) → usa su message
      // - Si es algo inesperado (string, number, etc.) → usa el genérico
      this.logger.error(
        `Error procesando notificación: ${
          error instanceof Error ? error.message : 'Error desconocido'
        }`,
      );

      // Se re-lanza el error para que el handler global de NestJS
      // lo convierta en la respuesta HTTP correspondiente:
      // - BadRequestException → 400
      // - ConflictException → 409
      // - ServiceUnavailableException → 503
      //
      // ¿Por qué re-lanzar y no "swallow" el error?
      // Si se respondiera 200 con un error, MockPay asumiría que el
      // webhook fue procesado correctamente y NO lo reintentaría.
      // El pago quedaría "perdido" (el estudiante pagó pero la BD
      // no se actualizó). Al responder con un error (4xx/5xx),
      // MockPay sabe que falló y puede reintentar el envío.
      throw error;
    }
  }
}   