import { LiveAnnouncer } from '@angular/cdk/a11y';
import { DestroyRef, Injectable, Injector, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

import { CicloSesionService } from '../clientes/ciclo-sesion';
import type { Superficie } from '../superficie/superficie';
import { SUPERFICIE } from '../superficie/superficie-activa';
import { AsistenteCliente, ErrorTransmision } from './asistente.cliente';
import {
  MAXIMO_RONDAS,
  MapaPlacas,
  anuncioDeRespuesta,
  aplicarEvento,
  construirConsulta,
  herramientasDeclaradas,
  mensajeDeError,
  mensajeRespuesta,
  notaDeOcultacion,
  ocultarDatosPersonales,
  respuestaVacia,
  rutaDeContexto,
  type EventoAsistente,
  type Llamada,
  type MensajeAsistente,
  type MensajeUi,
  type NombreHerramienta,
  type RespuestaUi,
} from './asistente.logica';
import type { ResultadoHerramienta } from './herramientas-asistente';

/** Superficie fijada en compilación (como en `app.routes.ts`); sin ella (`todo`, `ng test`) no existe. */
declare const QX_SUPERFICIE: Superficie | undefined;

/**
 * Qué hace el asistente: nada (`inactivo`), esperando la primera respuesta (`enviando`), recibiendo texto
 * (`transmitiendo`), ejecutando herramientas en el dispositivo (`herramienta`) o detenido por una falla (`error`).
 */
export type EstadoAsistente = 'inactivo' | 'enviando' | 'transmitiendo' | 'herramienta' | 'error';

/** Ejecuta una llamada en el dispositivo (lo inyectan las pruebas; por defecto, `HerramientasAsistente` con `import()`). */
export type EjecutorHerramientas = (llamada: Llamada, placas: MapaPlacas) => Promise<ResultadoHerramienta>;

/**
 * Conversación con el asistente, solo en memoria (signals de un servicio raíz del chunk diferido): nada en
 * `localStorage`, `sessionStorage` ni IndexedDB. Sobrevive a la navegación dentro de la app y se pierde al recargar.
 *
 * Cada pregunta: se ocultan los datos personales (las placas quedan como `[PLACA_n]` en un mapa local), se envía el
 * historial recortado con el contexto de la pantalla y se pintan los fragmentos. Si el modelo pide herramientas, se
 * ejecutan en el dispositivo y se reenvía el historial con los resultados (máximo 3 rondas). «Detener» y «Nueva
 * conversación» abortan la petición en curso conservando lo recibido. Al terminar cada respuesta se anuncia una sola vez
 * con `LiveAnnouncer`. Al cerrarse la sesión o pasar a otra cuenta (`CicloSesionService`) la conversación y el mapa de
 * placas se borran: la navegación tras salir no recarga y la siguiente persona no debe verlos.
 */
@Injectable({ providedIn: 'root' })
export class AsistenteService {
  private readonly cliente = inject(AsistenteCliente);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly anunciador = inject(LiveAnnouncer);
  private readonly superficie = inject(SUPERFICIE);

  private readonly _mensajes = signal<readonly MensajeUi[]>([]);
  private readonly _estado = signal<EstadoAsistente>('inactivo');
  private readonly _herramienta = signal<NombreHerramienta | null>(null);

  /** Conversación en pantalla (la persona ve su texto original). */
  readonly mensajes = this._mensajes.asReadonly();
  readonly estado = this._estado.asReadonly();
  /** Herramienta que corre ahora en el dispositivo. */
  readonly herramienta = this._herramienta.asReadonly();
  /** true mientras hay una petición o una herramienta en curso. */
  readonly ocupado = computed(() => this._estado() === 'enviando' || this._estado() === 'transmitiendo' || this._estado() === 'herramienta');
  readonly vacia = computed(() => this._mensajes().length === 0);

  /** Historial tal como viaja (sin datos personales). */
  private historial: MensajeAsistente[] = [];
  private readonly placas = new MapaPlacas();
  private controlador: AbortController | null = null;
  private siguienteId = 1;
  /** Herramientas que este build ejecuta en el dispositivo (DD-10). */
  private readonly declaradas = herramientasDeclaradas(typeof QX_SUPERFICIE === 'undefined' || QX_SUPERFICIE !== 'backoffice');
  private ejecutor: EjecutorHerramientas | null = null;

  constructor() {
    const retirar = inject(CicloSesionService).alCambiarDeUsuario(() => this.nuevaConversacion());
    inject(DestroyRef).onDestroy(retirar);
  }

  /** Sustituye el ejecutor de herramientas (pruebas). */
  usarEjecutor(ejecutor: EjecutorHerramientas): void {
    this.ejecutor = ejecutor;
  }

  /** Envía una pregunta. Ignora textos vacíos y envíos mientras hay otra respuesta en curso. */
  async enviar(texto: string): Promise<void> {
    const limpio = texto.trim();
    if (!limpio || this.ocupado()) return;
    const oculto = ocultarDatosPersonales(limpio, this.placas);
    this.historial.push({ rol: 'usuario', texto: oculto.texto });
    this._mensajes.update((lista) => [...lista, { id: this.siguienteId++, rol: 'persona', texto: limpio, nota: notaDeOcultacion(oculto.conteos) }]);
    await this.responder();
  }

  /** Vuelve a pedir la última respuesta que falló o se detuvo, con la misma pregunta. */
  async reintentar(): Promise<void> {
    const ultima = this._mensajes().at(-1);
    if (this.ocupado() || ultima?.rol !== 'asistente' || (ultima.estado !== 'error' && ultima.estado !== 'detenida')) return;
    // El historial quedó en la pregunta (más lo que alcanzó a llegar): se quita esa respuesta parcial.
    if (this.historial.at(-1)?.rol === 'asistente') this.historial.pop();
    this._mensajes.update((lista) => lista.slice(0, -1));
    await this.responder();
  }

  /** Detiene la respuesta en curso; lo recibido se conserva. */
  detener(): void {
    this.controlador?.abort();
  }

  /** Borra la conversación y el mapa de placas (y detiene lo que esté en curso). */
  nuevaConversacion(): void {
    this.detener();
    this.controlador = null;
    this.historial = [];
    this.placas.limpiar();
    this._mensajes.set([]);
    this._estado.set('inactivo');
    this._herramienta.set(null);
  }

  private async responder(): Promise<void> {
    const controlador = new AbortController();
    this.controlador = controlador;
    const base = this.historial.length;
    const id = this.siguienteId++;
    this._mensajes.update((lista) => [...lista, respuestaVacia(id)]);
    this._estado.set('enviando');
    let textoTotal = '';

    try {
      for (let ronda = 0; ; ronda++) {
        let textoRonda = '';
        let llamadas: Llamada[] = [];
        let fin: EventoAsistente | null = null;
        const consulta = construirConsulta(this.historial, { superficie: this.superficie, ruta: rutaDeContexto(this.router.url), herramientas: this.declaradas });
        await this.cliente.transmitir(
          consulta,
          (evento) => {
            if (controlador.signal.aborted) return;
            if (evento.tipo === 'texto') {
              textoRonda += evento.texto ?? '';
              textoTotal += evento.texto ?? '';
              this._estado.set('transmitiendo');
            } else if (evento.tipo === 'herramientas') {
              llamadas = [...llamadas, ...(evento.llamadas ?? [])];
            } else {
              fin = evento;
            }
            this.actualizar(id, (r) => aplicarEvento(r, evento));
          },
          controlador.signal,
        );
        const cierre = fin as EventoAsistente | null;
        if (cierre?.tipo === 'error') {
          this.cerrarTurno(base, textoTotal, 'error');
          return;
        }
        if (cierre?.tipo !== 'fin' || cierre.motivo !== 'herramientas') {
          // Turno completo: las rondas de herramientas quedan en el historial como contexto de lo que siga.
          this.historial.push(mensajeRespuesta(textoRonda));
          this.cerrarTurno(base, textoTotal, 'inactivo', true);
          return;
        }
        if (!llamadas.length || ronda >= MAXIMO_RONDAS) {
          this.fallar(id, base, textoTotal, llamadas.length ? 'demasiadas_rondas' : 'respuesta_invalida');
          return;
        }
        this.historial.push(mensajeRespuesta(textoRonda, llamadas));
        await this.ejecutarHerramientas(id, llamadas, controlador.signal);
        this._estado.set('enviando');
      }
    } catch (e) {
      const error = e instanceof ErrorTransmision ? e : new ErrorTransmision('red');
      if (error.code === 'detenido') {
        // «Nueva conversación» ya limpió todo; «Detener» conserva lo recibido.
        if (this.controlador !== controlador) return;
        this.actualizar(id, (r) => ({ ...r, estado: 'detenida', herramienta: null }));
        this.cerrarTurno(base, textoTotal, 'inactivo');
        return;
      }
      this.fallar(id, base, textoTotal, error.code, error.status, error.reintentarEn);
    } finally {
      if (this.controlador === controlador) this.controlador = null;
    }
  }

  private async ejecutarHerramientas(id: number, llamadas: readonly Llamada[], senal: AbortSignal): Promise<void> {
    const ejecutor = this.ejecutor ?? (await this.cargarEjecutor());
    for (const llamada of llamadas) {
      if (senal.aborted) throw new ErrorTransmision('detenido');
      this._estado.set('herramienta');
      this._herramienta.set(llamada.nombre);
      this.actualizar(id, (r) => ({ ...r, estado: 'herramienta', herramienta: llamada.nombre }));
      const resultado = await ejecutor(llamada, this.placas);
      // Detenida (o conversación nueva) mientras corría: el resultado ya no pertenece a este historial.
      if (senal.aborted) throw new ErrorTransmision('detenido');
      this.historial.push({ rol: 'herramienta', llamada_id: llamada.id, nombre: llamada.nombre, resultado });
    }
    this._herramienta.set(null);
  }

  /** `HerramientasAsistente` llega con `import()` la primera vez que el modelo pide una herramienta. */
  private async cargarEjecutor(): Promise<EjecutorHerramientas> {
    const { HerramientasAsistente } = await import('./herramientas-asistente');
    const herramientas = this.injector.get(HerramientasAsistente);
    this.ejecutor = (llamada, placas) => herramientas.ejecutar(llamada, { placas, ahora: new Date() });
    return this.ejecutor;
  }

  private fallar(id: number, base: number, textoTotal: string, code: string, status = 0, reintentarEn: number | null = null): void {
    this.actualizar(id, (r) => ({ ...r, estado: 'error', herramienta: null, error: mensajeDeError(code, status, reintentarEn) }));
    this.cerrarTurno(base, textoTotal, 'error');
  }

  /**
   * Cierra el turno y lo anuncia. Un turno que no terminó (error o detenido) deja el historial coherente: se descartan
   * sus rondas de herramientas y, si llegó algo de texto, queda como respuesta.
   */
  private cerrarTurno(base: number, textoTotal: string, estado: EstadoAsistente, completo = false): void {
    if (!completo) {
      this.historial = this.historial.slice(0, base);
      if (textoTotal) this.historial.push(mensajeRespuesta(textoTotal));
    }
    this._herramienta.set(null);
    this._estado.set(estado);
    const ultima = this._mensajes().at(-1);
    if (ultima?.rol !== 'asistente') return;
    try {
      this.anunciador.announce(anuncioDeRespuesta(ultima), 'polite').catch(() => undefined);
    } catch {
      // Sin región de anuncios (la página se está cerrando): la respuesta ya está en pantalla.
    }
  }

  private actualizar(id: number, cambio: (respuesta: RespuestaUi) => RespuestaUi): void {
    this._mensajes.update((lista) => lista.map((m) => (m.id === id && m.rol === 'asistente' ? cambio(m) : m)));
  }
}
