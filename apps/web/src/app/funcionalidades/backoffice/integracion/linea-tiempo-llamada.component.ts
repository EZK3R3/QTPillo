import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import type { PeticionResumen, RespuestaIntegracion } from '../../../compartido/clientes/integracion-cliente';
import { formatearFechaHora } from '../../../compartido/ui/formato-es-co';
import type { EventoCustodia, FilaAuditoriaIntegracion } from './integracion.service';
import { codigoInt, mensajeCodigo } from './integracion.logica';

export type EstadoHito = 'pendiente' | 'ok' | 'error' | 'ausente';

export interface HitoLlamada {
  readonly clave: 'peticion' | 'respuesta' | 'auditoria' | 'custodia';
  readonly titulo: string;
  readonly estado: EstadoHito;
  readonly detalle: string;
  readonly nota: string;
}

export interface DatosLineaTiempo {
  readonly peticion: PeticionResumen | null;
  readonly respuesta: RespuestaIntegracion | null;
  /** Fila de `auditoria_log` que dejó la llamada, buscada después de responder. */
  readonly auditoria: FilaAuditoriaIntegracion | null;
  readonly auditoriaEsperada: string | null;
  readonly custodia: EventoCustodia | null;
  readonly custodiaEsperada: string | null;
  /** `true` mientras la llamada está en vuelo. */
  readonly enCurso: boolean;
}

const milisegundos = (ms: number | null | undefined): string => (ms === null || ms === undefined ? '—' : `${ms} ms`);

/**
 * Los cuatro hitos de una llamada de integración, en orden: qué se pidió, qué contestó el servidor, qué fila
 * dejó en `auditoria_log` y qué evento encadenó en la custodia. Es una función pura: la pantalla solo la pinta.
 */
export function construirLineaTiempo(datos: DatosLineaTiempo): HitoLlamada[] {
  const { peticion, respuesta, auditoria, custodia } = datos;
  const hitos: HitoLlamada[] = [];

  hitos.push({
    clave: 'peticion',
    titulo: 'Petición',
    estado: peticion ? 'ok' : 'pendiente',
    detalle: peticion ? peticion.destino : 'Sin llamada todavía.',
    nota: peticion ? `Argumentos: ${peticion.argumentos.join(', ') || 'ninguno'}${peticion.conValidador ? ' · con JWT del validador' : ''}` : '',
  });

  const codigo = respuesta ? codigoInt(respuesta.codigo) : null;
  hitos.push({
    clave: 'respuesta',
    titulo: 'Respuesta',
    estado: datos.enCurso ? 'pendiente' : respuesta ? (respuesta.codigo === null ? 'ok' : 'error') : 'pendiente',
    detalle: respuesta
      ? respuesta.codigo === null
        ? `Correcta en ${milisegundos(respuesta.duracionMs)}${respuesta.httpEstado ? ` · HTTP ${respuesta.httpEstado}` : ''}`
        : `${codigo} (${respuesta.codigo})${respuesta.httpEstado ? ` · HTTP ${respuesta.httpEstado}` : ''}`
      : datos.enCurso
        ? 'Esperando al servidor…'
        : 'Sin respuesta todavía.',
    nota: respuesta ? mensajeCodigo(respuesta.codigo) : '',
  });

  hitos.push({
    clave: 'auditoria',
    titulo: 'Auditoría',
    estado: auditoria ? 'ok' : respuesta ? 'ausente' : 'pendiente',
    detalle: auditoria
      ? `${auditoria.accion} · ${auditoria.resultado} · ${milisegundos(auditoria.duracionMs)}`
      : datos.auditoriaEsperada
        ? `Se esperaba ${datos.auditoriaEsperada}`
        : 'Sin fila todavía.',
    nota: auditoria ? formatearFechaHora(auditoria.ocurridoEn) : 'La fila la escribe el servidor; puede tardar un instante en ser visible.',
  });

  hitos.push({
    clave: 'custodia',
    titulo: 'Custodia',
    estado: custodia ? 'ok' : datos.custodiaEsperada ? (respuesta && respuesta.codigo === null ? 'ausente' : 'pendiente') : 'ausente',
    detalle: custodia
      ? `#${custodia.secuencia} ${custodia.accion} · ${custodia.hash.slice(0, 12)}…`
      : datos.custodiaEsperada
        ? `Se esperaba ${datos.custodiaEsperada}`
        : 'Esta llamada no encadena custodia.',
    nota: custodia ? formatearFechaHora(custodia.ocurridoEn) : '',
  });

  return hitos;
}

/** Línea de tiempo de una llamada: petición → respuesta → fila de auditoría → evento de custodia. */
@Component({
  selector: 'qx-linea-tiempo-llamada',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="linea" data-testid="linea-tiempo-llamada">
      @for (hito of hitos(); track hito.clave) {
        <li [attr.data-testid]="'hito-' + hito.clave" [attr.data-estado]="hito.estado">
          <span class="marca" aria-hidden="true"></span>
          <div class="cuerpo">
            <p class="titulo">{{ hito.titulo }} <span class="estado">{{ etiqueta(hito.estado) }}</span></p>
            <p class="detalle">{{ hito.detalle }}</p>
            @if (hito.nota) {
              <p class="nota">{{ hito.nota }}</p>
            }
          </div>
        </li>
      }
    </ol>
  `,
  styles: `
    .linea { display: grid; gap: var(--qx-space-3); list-style: none; margin: 0; padding: 0; }
    li { display: grid; grid-template-columns: 14px 1fr; gap: var(--qx-space-3); align-items: start; }
    .marca { width: 12px; height: 12px; margin-top: 6px; border-radius: 50%; background: var(--qx-border); }
    li[data-estado='ok'] .marca { background: var(--qx-success); }
    li[data-estado='error'] .marca { background: var(--qx-danger); }
    li[data-estado='ausente'] .marca { background: var(--qx-warning); }
    .cuerpo { display: grid; gap: 2px; }
    .titulo { margin: 0; font-weight: var(--qx-weight-bold); font-size: var(--qx-size-sm); }
    .estado { margin-left: var(--qx-space-2); font-weight: var(--qx-weight-normal); color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
    .detalle { margin: 0; font-family: var(--qx-font-mono); font-size: var(--qx-size-xs); overflow-wrap: anywhere; }
    .nota { margin: 0; color: var(--qx-text-muted); font-size: var(--qx-size-xs); }
  `,
})
export class LineaTiempoLlamadaComponent {
  readonly datos = input.required<DatosLineaTiempo>();

  protected readonly hitos = () => construirLineaTiempo(this.datos());

  protected etiqueta(estado: EstadoHito): string {
    return { pendiente: 'pendiente', ok: 'hecho', error: 'con error', ausente: 'sin registro' }[estado];
  }
}
