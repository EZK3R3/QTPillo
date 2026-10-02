import { Injectable, InjectionToken, inject } from '@angular/core';

import { environment } from '../../../environments/environment';
import { ErrorApi, construirUrl, leerProblema } from './api-custodia.logica';
import { LIMITE_PETICION_MS, LIMITE_TRANSFERENCIA_MS, senalConLimite } from './red';
import { SupabaseService } from './supabase.service';

/** Comprueba en tiempo de ejecución que el cuerpo tiene la forma del tipo generado (DA-26). */
export type GuardaForma<T> = (valor: unknown) => valor is T;

/** Base de services/api (`PUBLIC_API_URL`); las pruebas la sobreescriben sin tocar el entorno generado. */
export const API_CUSTODIA_URL = new InjectionToken<string>('API_CUSTODIA_URL', {
  providedIn: 'root',
  factory: () => environment.apiUrl,
});

const ACEPTA = 'application/json, application/problem+json';

/**
 * Cliente de services/api. Cada llamada lleva `Authorization: Bearer <access_token>` de la sesión Supabase
 * vigente (nunca la clave anon ni un secreto), sin cookies ni credenciales. Las respuestas de error se leen
 * como `application/problem+json` → `ErrorApi {code, status, retryAfter?}`; una respuesta 2xx que no cumple la
 * forma del tipo generado es fallo cerrado (`respuesta_invalida` → `API-FORMA` / `DEC-FORMA` / `ING-SRV-FORMA`).
 * Sin `PUBLIC_API_URL` el cliente no está `configurado` y cualquier llamada falla con `api_no_configurada`.
 * Lo usan el original con motivo, las decisiones (`api`) y la ingesta `api` (originales multipart y reporte).
 * Cada petición vence a los `LIMITE_PETICION_MS` (los formularios con fotos, a los `LIMITE_TRANSFERENCIA_MS`): una
 * respuesta que no llega se trata como falla de red (`red`) y la cola reintenta con su espera.
 */
@Injectable({ providedIn: 'root' })
export class ApiCustodiaCliente {
  private readonly supabase = inject(SupabaseService);

  /** Base sin barra final; vacía cuando el entorno no declara API. */
  readonly baseUrl = inject(API_CUSTODIA_URL).trim().replace(/\/+$/, '');
  readonly configurado = this.baseUrl.length > 0;

  /** `GET ruta` → cuerpo validado con `esForma`. */
  get<T>(ruta: string, esForma: GuardaForma<T>): Promise<T> {
    return this.solicitar('GET', ruta, undefined, esForma, [200]);
  }

  /**
   * `POST ruta` con cuerpo JSON → cuerpo validado con `esForma` (201 esperado; 200 también se acepta). `cabeceras`
   * añade las propias del contrato (p. ej. `Qtpillo-Recibos`); nunca reemplaza `Authorization`.
   */
  post<T>(ruta: string, cuerpo: unknown, esForma: GuardaForma<T>, cabeceras: Readonly<Record<string, string>> = {}): Promise<T> {
    return this.solicitar('POST', ruta, cuerpo, esForma, [200, 201], cabeceras);
  }

  /** `POST ruta` multipart (`FormData`): el navegador fija `Content-Type` con el límite; 201 esperado, 200 admitido. */
  postFormulario<T>(ruta: string, formulario: FormData, esForma: GuardaForma<T>): Promise<T> {
    return this.solicitar('POST', ruta, formulario, esForma, [200, 201], {}, LIMITE_TRANSFERENCIA_MS);
  }

  /** URL absoluta de una ruta relativa de la API. */
  url(ruta: string): string {
    return construirUrl(this.baseUrl, ruta);
  }

  private async solicitar<T>(
    metodo: 'GET' | 'POST',
    ruta: string,
    cuerpo: unknown,
    esForma: GuardaForma<T>,
    exitos: readonly number[],
    cabecerasExtra: Readonly<Record<string, string>> = {},
    limiteMs = LIMITE_PETICION_MS,
  ): Promise<T> {
    if (!this.configurado) throw new ErrorApi('api_no_configurada', 0);
    const token = await this.token();
    if (!token) throw new ErrorApi('sesion_ausente', 401);

    const esFormulario = typeof FormData !== 'undefined' && cuerpo instanceof FormData;
    const cabeceras: Record<string, string> = { ...cabecerasExtra, Accept: ACEPTA, Authorization: `Bearer ${token}` };
    if (metodo === 'POST' && !esFormulario) cabeceras['Content-Type'] = 'application/json';

    let respuesta: Response;
    try {
      respuesta = await fetch(this.url(ruta), {
        method: metodo,
        headers: cabeceras,
        body: metodo === 'POST' ? (esFormulario ? cuerpo : JSON.stringify(cuerpo ?? {})) : undefined,
        credentials: 'omit',
        cache: 'no-store',
        signal: senalConLimite(limiteMs),
      });
    } catch {
      throw new ErrorApi('red', 0);
    }

    if (!exitos.includes(respuesta.status)) {
      const problema: unknown = await respuesta.json().catch(() => null);
      throw leerProblema(respuesta.status, problema, respuesta.headers.get('Retry-After'));
    }
    const datos: unknown = await respuesta.json().catch(() => undefined);
    if (!esForma(datos)) throw new ErrorApi('respuesta_invalida', respuesta.status);
    return datos;
  }

  private async token(): Promise<string | null> {
    try {
      const { data } = await this.supabase.cliente.auth.getSession();
      return data.session?.access_token ?? null;
    } catch {
      return null;
    }
  }
}
