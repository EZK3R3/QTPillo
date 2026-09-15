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
  /** URL base de services/api cuando ingestaAdaptador = 'api'. */
  readonly apiUrl: string;
  /** Intervalo del polling de respaldo cuando Realtime no se suscribe. */
  readonly pollingMs: number;
}
