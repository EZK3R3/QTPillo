/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

/**
 * Respuesta de GET /oauth/transaccion/{transaccion} del servidor MCP (canal OpenCode): lo que la persona ve en /autorizar-mcp antes de conectar su cuenta. valido es true solo si la transacción está pendiente, vigente y su redirección cumple la regla vigente (loopback u origen https permitido). cliente_nombre es el nombre que el propio cliente declaró al registrarse (no verificado; saneado o null) y redirect_host el host al que volverá el código de autorización (null si la redirección ya no se admite). Sin client_id, state, challenge, URL completa ni datos de la persona.
 */
export interface OauthTransaccionV1 {
  /**
   * true solo si la transacción puede aprobarse ahora.
   */
  valido: boolean;
  /**
   * Vencimiento de la transacción (ISO 8601 con zona).
   */
  expira_en: string;
  /**
   * Nombre declarado por el cliente OAuth al registrarse; no está verificado. null si no declaró uno válido.
   */
  cliente_nombre: string | null;
  /**
   * Host (sin esquema, puerto ni ruta) al que volverá el código; null si la redirección no se admite.
   */
  redirect_host: string | null;
  /**
   * true si el código vuelve a este mismo equipo (127.0.0.1, localhost o ::1), como hace OpenCode.
   */
  redirect_loopback: boolean;
}
