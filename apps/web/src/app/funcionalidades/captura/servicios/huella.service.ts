import { Injectable } from '@angular/core';

import { sha256Hex } from './hash.service';

/** Datos del aparato que entran en la huella. Nada de canvas, WebGL, audio ni fuentes. */
export interface DatosHuella {
  readonly userAgent: string;
  readonly plataforma: string;
  readonly idioma: string;
  readonly zonaHoraria: string;
  readonly resolucion: string;
}

/**
 * Huella NO identificativa del dispositivo: SHA-256 de cinco datos que el navegador ya expone,
 * truncada a 32 hex (cumple `^[0-9a-f]{16,64}$`). Solo agrupa envíos del mismo aparato para la
 * señal de ráfaga; no permite reconocer a la persona.
 */
export async function calcularHuella(datos: DatosHuella): Promise<string> {
  const base = [datos.userAgent, datos.plataforma, datos.idioma, datos.zonaHoraria, datos.resolucion].join('|');
  return (await sha256Hex(base)).slice(0, 32);
}

export function datosDelNavegador(): DatosHuella {
  const pantalla = typeof screen === 'undefined' ? null : screen;
  return {
    userAgent: navigator.userAgent ?? '',
    plataforma: navigator.platform ?? '',
    idioma: navigator.language ?? '',
    zonaHoraria: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
    resolucion: pantalla ? `${pantalla.width}x${pantalla.height}@${globalThis.devicePixelRatio ?? 1}` : '',
  };
}

@Injectable({ providedIn: 'root' })
export class HuellaService {
  private memo: Promise<string> | null = null;

  huella(): Promise<string> {
    this.memo ??= calcularHuella(datosDelNavegador());
    return this.memo;
  }
}
