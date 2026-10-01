import type { PreferenciaEntrenamientoV1 } from '@contratos/generated/ts/preferencia_entrenamiento.v1';

import type { DatosConfirmacion } from '../../compartido/ui/dialogo-confirmacion.component';
import { formatearFechaHora } from '../captura/formato';

/**
 * Uso de las fotos de un reporte para entrenar y mejorar el sistema (DA-88, RD-05): lo que dice `preferencia_entrenamiento.v1`
 * en palabras del ciudadano y la confirmación irreversible de «Excluir mis fotos del entrenamiento». La exclusión no
 * cambia el trámite del reporte y no tiene vuelta atrás.
 */

export interface VistaPreferencia {
  readonly excluidas: boolean;
  readonly titulo: string;
  readonly detalle: string;
}

export function presentarPreferencia(p: PreferenciaEntrenamientoV1): VistaPreferencia {
  if (!p.fotos_excluidas) {
    return {
      excluidas: false,
      titulo: 'Tus fotos difuminadas ayudan a entrenar y mejorar el sistema',
      detalle: 'Puedes excluirlas de este reporte. No cambia su trámite y no se puede deshacer.',
    };
  }
  const cuando = p.excluidas_en ? formatearFechaHora(p.excluidas_en) : null;
  const via = p.via === 'captura' ? 'al reportar' : p.via === 'mis_reportes' ? 'desde Mis reportes' : null;
  const origen = [via, cuando ? `el ${cuando}` : null].filter(Boolean).join(', ');
  const retiro =
    p.retiro_fotos === 'pendiente'
      ? ' Ya estaban en una copia para entrenar: las retiramos en la próxima actualización.'
      : p.retiro_fotos === 'completado'
        ? ' Ya las retiramos de la copia para entrenar.'
        : '';
  return {
    excluidas: true,
    titulo: 'Excluiste las fotos de este reporte del entrenamiento',
    detalle: `${origen ? `Lo elegiste ${origen}. ` : ''}No se usan para entrenar ni mejorar el sistema.${retiro}`,
  };
}

export const DATOS_EXCLUIR_FOTOS: DatosConfirmacion = {
  titulo: '¿Excluir las fotos de este reporte del entrenamiento?',
  descripcion: 'Las fotos y la placa dejan de usarse para entrenar y mejorar el sistema. Tu reporte sigue su trámite igual.',
  aviso: 'No se puede deshacer.',
  textoConfirmar: 'Excluir mis fotos',
  textoCancelar: 'Cancelar',
};

export type CodigoEntrenamiento = 'ENT-AUTOR' | 'ENT-CONTRATO' | 'ENT-NO-DISPONIBLE' | 'ENT-RED' | 'ENT-SERVIDOR';

export const MENSAJE_ENTRENAMIENTO: Readonly<Record<CodigoEntrenamiento, string>> = {
  'ENT-AUTOR': 'Solo quien hizo el reporte, con su misma sesión, puede decidir sobre sus fotos.',
  'ENT-CONTRATO': 'La respuesta no tiene la forma esperada; no podemos mostrar esta opción.',
  'ENT-NO-DISPONIBLE': 'Esta opción todavía no está disponible en este entorno.',
  'ENT-RED': 'No hay conexión con el servidor. Inténtalo de nuevo.',
  'ENT-SERVIDOR': 'No pudimos completar la solicitud. Inténtalo más tarde.',
};

export function traducirErrorEntrenamiento(error: unknown): { readonly codigo: CodigoEntrenamiento; readonly mensaje: string } {
  const e = (error && typeof error === 'object' ? error : {}) as { code?: unknown; message?: unknown };
  const mensaje = typeof e.message === 'string' ? e.message : '';
  const codigo: CodigoEntrenamiento =
    e.code === 'ENT-CONTRATO'
      ? 'ENT-CONTRATO'
      : e.code === 'RPC-NO-DISPONIBLE'
        ? 'ENT-NO-DISPONIBLE'
        : e.code === '42501' || /exclusion_no_autorizada/.test(mensaje)
          ? 'ENT-AUTOR'
          : error instanceof TypeError || /failed to fetch|networkerror|load failed/i.test(mensaje)
            ? 'ENT-RED'
            : 'ENT-SERVIDOR';
  return { codigo, mensaje: MENSAJE_ENTRENAMIENTO[codigo] };
}
