import { Injectable, inject, signal } from '@angular/core';
import type { FichaIntegradaV1 } from '@contratos/generated/ts/ficha_integrada.v1';

import { ApiCustodiaCliente } from '../../../compartido/clientes/api-custodia.cliente';
import {
  ErrorContratoFicha,
  FICHA_CARGANDO,
  FICHA_NO_CONFIGURADA,
  estadoDeError,
  estadoDeFicha,
  rutaFichaIntegrada,
  type EstadoFicha,
} from '../expediente/ficha-integrada.logica';

const esObjeto = (valor: unknown): valor is Record<string, unknown> => typeof valor === 'object' && valor !== null && !Array.isArray(valor);

/**
 * Ficha integrada del vehículo objetivo de UN expediente (DA-96; lo provee `qx-expediente`, como la retroalimentación):
 * `GET /v1/reportes/{reporte_id}/ficha-integrada` en la API con el JWT del personal (`ApiCustodiaCliente`). Estados
 * `cargando | lista | sin_placa | no_configurada | error` con su código `FICHA-*`; la respuesta se valida contra
 * `ficha_integrada.v1` (validador cargado con `import()`) y su `reporte_id` contra el pedido antes de pintarse (fallo
 * cerrado → `FICHA-CONTRATO`). Una sola petición por reporte mientras la pantalla vive: el resultado, también un error,
 * queda en memoria por `reporte_id` y una recarga del expediente no vuelve a consultar; solo `reintentar` lo hace.
 * Nada se guarda en el dispositivo. La consulta corre aparte de la carga del expediente y nunca la bloquea.
 */
@Injectable()
export class FichaIntegradaService {
  private readonly api = inject(ApiCustodiaCliente);

  /** Estado de la ficha del reporte abierto. */
  readonly estado = signal<EstadoFicha>(FICHA_CARGANDO);
  private reporteId: string | null = null;
  /** Consultas en curso o resueltas, por `reporte_id`; solo `reintentar` borra una. */
  private readonly consultas = new Map<string, Promise<EstadoFicha>>();
  private readonly resueltas = new Map<string, EstadoFicha>();

  /** Hay API configurada en este entorno (sin ella el estado es `no_configurada` y no sale ninguna petición). */
  get disponible(): boolean {
    return this.api.configurado;
  }

  /** Muestra la ficha del reporte: la de memoria si ya se consultó; si no, la consulta (una vez). */
  async cargar(reporteId: string): Promise<void> {
    this.reporteId = reporteId;
    const resuelta = this.resueltas.get(reporteId);
    if (resuelta) {
      this.estado.set(resuelta);
      return;
    }
    this.estado.set(FICHA_CARGANDO);
    let consulta = this.consultas.get(reporteId);
    if (!consulta) {
      consulta = this.consultar(reporteId).then((estado) => {
        this.resueltas.set(reporteId, estado);
        return estado;
      });
      this.consultas.set(reporteId, consulta);
    }
    const estado = await consulta;
    if (this.reporteId === reporteId) this.estado.set(estado);
  }

  /** Vuelve a consultar la ficha del reporte abierto (acción explícita de la persona). */
  async reintentar(): Promise<void> {
    const reporteId = this.reporteId;
    if (!reporteId || this.estado().estado === 'cargando') return;
    this.consultas.delete(reporteId);
    this.resueltas.delete(reporteId);
    await this.cargar(reporteId);
  }

  private async consultar(reporteId: string): Promise<EstadoFicha> {
    if (!this.api.configurado) return FICHA_NO_CONFIGURADA;
    try {
      const cuerpo = await this.api.get(rutaFichaIntegrada(reporteId), esObjeto);
      const { validarContraEsquema } = await import('../../../compartido/contratos/validador-esquema');
      if (!(await validarContraEsquema('ficha_integrada.v1', cuerpo)).valido) throw new ErrorContratoFicha();
      const ficha = cuerpo as unknown as FichaIntegradaV1;
      if (ficha.reporte_id !== reporteId.toLowerCase()) throw new ErrorContratoFicha();
      return estadoDeFicha(ficha);
    } catch (e) {
      return estadoDeError(e);
    }
  }
}
