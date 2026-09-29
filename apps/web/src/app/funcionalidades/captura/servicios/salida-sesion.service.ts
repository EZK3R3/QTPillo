import { Dialog } from '@angular/cdk/dialog';
import { Injectable, inject } from '@angular/core';

import { SesionService, type AlcanceCierre } from '../../../compartido/clientes/sesion.service';
import { abrirEleccion } from '../../../compartido/ui/dialogo-confirmacion.component';
import { ALMACEN_COLA, crearAlmacenCola } from './almacen-cola';
import { EJECUTOR_EXCLUSIVO, FABRICA_CANAL_COLA, NOMBRE_CERROJO } from './cola-offline.service';
import { PLAZO_RETENCION_DISPOSITIVO_DIAS } from './retencion-cola';

/** `salio`: sesión cerrada; `cancelada`: la persona siguió en la sesión; `ocupada`: un envío tenía el cerrojo. */
export type ResultadoSalida = 'salio' | 'cancelada' | 'ocupada';

export const MENSAJE_SALIDA_OCUPADA = 'Se está enviando una captura. Intenta salir de nuevo en un momento.';

/**
 * Cierre de sesión que no deja capturas de la cuenta sin decisión (L07). Si el dispositivo guarda
 * capturas de este `uid` sin enviar, pregunta: seguir en la sesión, salir y enviarlas después (quedan
 * como «de otra sesión» y se purgan a los `PLAZO_RETENCION_DISPOSITIVO_DIAS` si nadie vuelve), o
 * descartarlas del dispositivo y salir. El descarte usa el cerrojo de la cola: nunca borra lo que otra
 * pestaña está subiendo.
 *
 * `alcance` pasa tal cual a `SesionService.cerrarSesion` (DA-76): `local` por defecto cierra solo la sesión de este
 * dispositivo; `global` también la de los demás, y la pantalla lo pide solo tras confirmarlo.
 */
@Injectable({ providedIn: 'root' })
export class SalidaSesionService {
  private readonly sesion = inject(SesionService);
  private readonly dialog = inject(Dialog);
  private readonly ejecutor = inject(EJECUTOR_EXCLUSIVO);
  private readonly fabricaCanal = inject(FABRICA_CANAL_COLA);
  private readonly almacenInyectado = inject(ALMACEN_COLA, { optional: true });
  private almacenPropio: ReturnType<typeof crearAlmacenCola> | null = null;

  private get almacen() {
    return this.almacenInyectado ?? (this.almacenPropio ??= crearAlmacenCola());
  }

  async cerrarSesion(alcance: AlcanceCierre = 'local'): Promise<ResultadoSalida> {
    const uid = this.sesion.uid();
    const propias = uid ? (await this.almacen.listar()).filter((e) => e.uid === uid) : [];
    if (propias.length) {
      const n = propias.length;
      const eleccion = await abrirEleccion(this.dialog, {
        titulo: n === 1 ? 'Tienes 1 captura sin enviar en este teléfono' : `Tienes ${n} capturas sin enviar en este teléfono`,
        descripcion:
          'Si sales y las envías después, se quedan guardadas hasta que vuelvas a entrar con esta cuenta. Si las descartas, las fotos no se envían y se borran de este teléfono.',
        aviso: `Si no vuelves a entrar con esta cuenta, se borran solas de este teléfono a los ${PLAZO_RETENCION_DISPOSITIVO_DIAS} días de la captura.`,
        textoCancelar: 'Seguir en la sesión',
        textoAlternativa: 'Salir y enviar después',
        textoConfirmar: 'Descartar y salir',
        peligro: true,
      });
      if (eleccion === 'cancelar') return 'cancelada';
      if (eleccion === 'confirmar') {
        const ids = propias.map((e) => e.reporte_id);
        const ejecutado = await this.ejecutor(NOMBRE_CERROJO, async () => {
          for (const id of ids) await this.almacen.borrar(id);
        });
        if (!ejecutado) return 'ocupada';
        this.avisarOtrasPestanas();
      }
    }
    await this.sesion.cerrarSesion(alcance);
    return 'salio';
  }

  private avisarOtrasPestanas(): void {
    const canal = this.fabricaCanal?.() ?? null;
    if (!canal) return;
    try {
      canal.postMessage('cambio');
    } catch {
      /* canal no disponible */
    } finally {
      canal.close();
    }
  }
}
