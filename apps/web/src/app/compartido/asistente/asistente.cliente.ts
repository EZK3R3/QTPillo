import { Injectable, InjectionToken, inject } from '@angular/core';

import { environment } from '../../../environments/environment';
import { SesionService } from '../clientes/sesion.service';
import { SupabaseService } from '../clientes/supabase.service';
import {
  ParserSse,
  RUTA_RESPUESTAS,
  SILENCIO_MAXIMO_MS,
  interpretarEvento,
  segundosDeEspera,
  type ConsultaAsistente,
  type EventoAsistente,
} from './asistente.logica';

/** Base de services/api (`PUBLIC_API_URL`, ya en `connect-src`); las pruebas la sobreescriben sin tocar el entorno. */
export const ASISTENTE_API_URL = new InjectionToken<string>('ASISTENTE_API_URL', {
  providedIn: 'root',
  factory: () => environment.apiUrl,
});

/**
 * El service worker de Angular deja pasar al navegador las peticiones con `ngsw-bypass` (cabecera o parámetro; el
 * parámetro no exige cambiar la política CORS de la API, que lo ignora). Sin él, el worker haría la petición por su
 * cuenta: «Detener» no cortaría la conexión (la API seguiría transmitiendo con su cupo ocupado) y el flujo quedaría a
 * merced de su proxy.
 */
export const SIN_SERVICE_WORKER = 'ngsw-bypass=1';

/**
 * Falla de una transmisión con un código estable: el `code` del `problem+json` de la API (`limite_asistente`,
 * `asistente_ocupado`, `contrato_invalido`…) o uno propio: `detenido` (la persona la detuvo o cerró el panel),
 * `sin_respuesta` (30 s sin datos), `sin_red`, `red`, `respuesta_invalida` (fuera de `asistente_evento.v1`),
 * `respuesta_incompleta` (el flujo terminó sin `fin` ni `error`) y `asistente_no_configurado`.
 */
export class ErrorTransmision extends Error {
  constructor(
    readonly code: string,
    readonly status = 0,
    readonly reintentarEn: number | null = null,
  ) {
    super(`asistente: ${code} (${status})`);
    this.name = 'ErrorTransmision';
  }
}

/**
 * Cliente de `POST /v1/asistente/respuestas` con `fetch` y lectura del `ReadableStream`: `Accept: text/event-stream`,
 * sin cookies (`credentials: 'omit'`), sin caché y con `AbortController` (Detener, cierre del panel y 30 s sin datos).
 * `Authorization: Bearer` solo con una sesión del personal (rol de `perfiles.rol`), con el token que ya tiene
 * `auth.getSession()`: nunca crea una sesión ni la pide a la persona. Nada se guarda en el navegador.
 */
@Injectable({ providedIn: 'root' })
export class AsistenteCliente {
  private readonly supabase = inject(SupabaseService);
  private readonly sesion = inject(SesionService);

  /** Base sin barra final; vacía cuando el entorno no declara API. */
  readonly baseUrl = inject(ASISTENTE_API_URL).trim().replace(/\/+$/, '');
  readonly configurado = this.baseUrl.length > 0;

  /**
   * Envía la consulta y entrega en orden cada evento a `alEvento`. Resuelve al recibir `fin` o `error`; rechaza con
   * `ErrorTransmision` ante un problema HTTP, la red, un evento fuera del contrato, un flujo sin cierre, 30 s sin datos o
   * `senal` abortada. Lo recibido antes de la falla ya se entregó.
   */
  async transmitir(
    consulta: ConsultaAsistente,
    alEvento: (evento: EventoAsistente) => void,
    senal: AbortSignal,
    silencioMaximoMs = SILENCIO_MAXIMO_MS,
  ): Promise<void> {
    if (!this.configurado) throw new ErrorTransmision('asistente_no_configurado');
    if (senal.aborted) throw new ErrorTransmision('detenido');
    const controlador = new AbortController();
    const abortar = (): void => controlador.abort();
    senal.addEventListener('abort', abortar, { once: true });
    let sinRespuesta = false;
    let plazo: ReturnType<typeof setTimeout> | undefined;
    const vigilar = (): void => {
      clearTimeout(plazo);
      plazo = setTimeout(() => {
        sinRespuesta = true;
        controlador.abort();
      }, silencioMaximoMs);
    };
    const errorDeRed = (): ErrorTransmision => {
      if (senal.aborted) return new ErrorTransmision('detenido');
      if (sinRespuesta) return new ErrorTransmision('sin_respuesta');
      return new ErrorTransmision(typeof navigator !== 'undefined' && navigator.onLine === false ? 'sin_red' : 'red');
    };

    try {
      vigilar();
      const cabeceras: Record<string, string> = { Accept: 'text/event-stream', 'Content-Type': 'application/json' };
      const token = await this.tokenDelPersonal();
      if (token) cabeceras['Authorization'] = `Bearer ${token}`;

      let respuesta: Response;
      try {
        respuesta = await fetch(`${this.baseUrl}${RUTA_RESPUESTAS}?${SIN_SERVICE_WORKER}`, {
          method: 'POST',
          headers: cabeceras,
          body: JSON.stringify(consulta),
          credentials: 'omit',
          cache: 'no-store',
          signal: controlador.signal,
        });
      } catch {
        throw errorDeRed();
      }
      if (!respuesta.ok) throw await errorHttp(respuesta);
      const tipo = respuesta.headers.get('Content-Type') ?? '';
      if (!/^text\/event-stream\b/i.test(tipo) || !respuesta.body) throw new ErrorTransmision('respuesta_invalida', respuesta.status);

      const lector = respuesta.body.getReader();
      const parser = new ParserSse();
      let cerrado = false;
      const entregar = (datos: readonly string[]): void => {
        for (const dato of datos) {
          const evento = interpretarEvento(dato);
          if (!evento) throw new ErrorTransmision('respuesta_invalida', respuesta.status);
          alEvento(evento);
          if (evento.tipo === 'fin' || evento.tipo === 'error') {
            cerrado = true;
            return;
          }
        }
      };
      try {
        while (!cerrado) {
          const { done, value } = await lector.read();
          if (done) {
            entregar(parser.terminar());
            break;
          }
          vigilar();
          entregar(parser.alimentar(value));
        }
      } catch (e) {
        if (e instanceof ErrorTransmision) throw e;
        throw errorDeRed();
      } finally {
        // Tras `fin`/`error` (o una falla) no se lee más: se libera la conexión.
        lector.cancel().catch(() => undefined);
      }
      if (!cerrado) throw new ErrorTransmision('respuesta_incompleta', respuesta.status);
    } finally {
      clearTimeout(plazo);
      senal.removeEventListener('abort', abortar);
    }
  }

  /** Token de acceso solo si la sesión es del personal (validador o administrador); nunca crea una sesión. */
  private async tokenDelPersonal(): Promise<string | null> {
    if (!this.sesion.esBackoffice()) return null;
    try {
      const { data } = await this.supabase.cliente.auth.getSession();
      const sesion = data.session;
      return sesion && !sesion.user.is_anonymous ? sesion.access_token : null;
    } catch {
      return null;
    }
  }
}

/** Respuesta HTTP de error → `ErrorTransmision` con el `code` del `problem+json` (o `http_<estado>`) y `Retry-After`. */
async function errorHttp(respuesta: Response): Promise<ErrorTransmision> {
  let code = `http_${respuesta.status}`;
  try {
    const cuerpo: unknown = await respuesta.json();
    const valor = typeof cuerpo === 'object' && cuerpo !== null ? (cuerpo as Record<string, unknown>)['code'] : undefined;
    if (typeof valor === 'string' && /^[a-z][a-z0-9_]{2,60}$/.test(valor)) code = valor;
  } catch {
    // Sin cuerpo legible: queda el código por estado.
  }
  return new ErrorTransmision(code, respuesta.status, segundosDeEspera(respuesta.headers.get('Retry-After')));
}
