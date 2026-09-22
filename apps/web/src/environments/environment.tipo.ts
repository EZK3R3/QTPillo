/**
 * Forma del entorno público del cliente. Los archivos environment.ts y
 * environment.development.ts los escribe scripts/generar-environment.mjs y no se versionan.
 * Todo lo que hay aquí viaja al navegador: nunca un secreto.
 */
export interface Environment {
  /** true en environment.ts (build de producción); false en environment.development.ts. */
  readonly produccion: boolean;
  /** https://<ref>.supabase.co — vacío si no hay proyecto configurado. */
  readonly supabaseUrl: string;
  /** Clave anon/publishable. La RLS es la barrera real. */
  readonly supabaseAnonKey: string;
  /** Cómo se ingesta el reporte: PostgREST (`rpc`) o services/api (`api`). */
  readonly ingestaAdaptador: 'rpc' | 'api';
  /** URL base de services/api (ingesta `api`, decisiones `api`, original con motivo). Vacía si no hay API. */
  readonly apiUrl: string;
  /** Intervalo del polling de respaldo cuando Realtime no se suscribe. */
  readonly pollingMs: number;
  /** Proveedor de CAPTCHA con variables neutrales (DA-19); vacío = desactivado. */
  readonly captchaProveedor: '' | 'turnstile';
  /** Clave pública del sitio del proveedor; vacía = sin CAPTCHA. La secreta vive solo en Auth de Supabase. */
  readonly captchaSiteKey: string;
  /** Camino de las decisiones humanas (DA-22): INSERT en `decisiones` o API de custodia. */
  readonly decisionAdaptador: 'insert' | 'api';
  /**
   * Superficie de este despliegue (DA-38): `portal` (PWA ciudadana), `backoffice` (personal) o `todo` (un solo
   * origen, por defecto). Cambia las rutas registradas y las cabeceras del hosting.
   */
  readonly superficie: 'portal' | 'backoffice' | 'todo';
  /**
   * Origen del backoffice cuando vive en otro dominio (`PUBLIC_BACKOFFICE_URL`, obligatoria en `portal`). Vacía =
   * mismo origen: «Ir al backoffice» navega a `/backoffice` dentro de la app.
   */
  readonly backofficeUrl: string;
  /** Origen del portal ciudadano (`PUBLIC_PORTAL_URL`, obligatoria en `backoffice`); vacía = mismo origen. */
  readonly portalUrl: string;
  /**
   * URL base del servidor MCP (`PUBLIC_MCP_URL`): la consola de integración llama `POST <mcpUrl>/mcp` y
   * `GET <mcpUrl>/salud`. Vacía = transporte MCP deshabilitado (la consola lo dice y deja solo REST).
   * Su origen debe estar en `connect-src` de la CSP; loopback solo en desarrollo (DA-30).
   */
  readonly mcpUrl: string;
}
