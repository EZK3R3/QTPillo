import { ChangeDetectionStrategy, Component, DestroyRef, ViewContainerRef, computed, inject, signal, viewChild, type ComponentRef } from '@angular/core';

import { CaptchaComponent, pedidorCaptcha } from '../../compartido/captcha/captcha.component';
import { traducirErrorCaptcha } from '../../compartido/captcha/captcha.logica';
import { SesionService } from '../../compartido/clientes/sesion.service';
import { PUERTO_MEDICION } from '../../compartido/medicion/puerto-medicion';
import { BotonComponent } from '../../compartido/ui/boton.component';
import { EsqueletoComponent } from '../../compartido/ui/esqueleto.component';
import { EstadoVacioComponent } from '../../compartido/ui/estado-vacio.component';
import { ColaPendientesComponent } from './cola-pendientes.component';
import { BotonGaleriaComponent } from './galeria/boton-galeria.component';
import { detectarMime, detectarMimeVideo, esVideoTestimonio } from './galeria/galeria.logica';
import { CARGAR_GALERIA, CARGAR_TESTIMONIO, MODO_GALERIA, type ComponenteGaleria, type ComponenteTestimonio } from './galeria/modo-galeria';
import { ConsentimientoComponent } from './consentimiento.component';
import { IndicadorPasosComponent } from './indicador-pasos.component';
import { construirPayload, type DatosRevision, type DisparoVisor, type FotoCapturada, type Recibo } from './modelo';
import { ReciboReporteComponent } from './recibo-reporte.component';
import { RevisionReporteComponent } from './revision-reporte.component';
import { SelectorModoCapturaComponent, type ModoCaptura } from './selector-modo-captura.component';
import { AyudaVigilanciaModalComponent } from './vigilancia/ayuda-vigilancia-modal.component';
import { ColaClipsService } from './vigilancia/cola-clips.service';
import type { ContextoEnvioClip } from './vigilancia/envio-clip.component';
import { VigilanciaComponent } from './vigilancia/vigilancia.component';
import { ColaOfflineService } from './servicios/cola-offline.service';
import { GpsService } from './servicios/gps.service';
import {
  ConsentimientoService,
  ErrorConsentimiento,
  type AvisoLegal,
  type ConsentimientoGuardado,
} from './servicios/consentimiento.service';
import { sha256Hex } from './servicios/hash.service';
import { HuellaService } from './servicios/huella.service';
import { ImagenService } from './servicios/imagen.service';
import { VisorCamaraComponent } from './visor-camara.component';

type Paso = 'cargando' | 'error' | 'consentimiento' | 'captura' | 'galeria' | 'revision' | 'recibo';

const NUMERO_PASO: Readonly<Partial<Record<Paso, number>>> = { consentimiento: 1, captura: 2, galeria: 2, revision: 3, recibo: 4 };

/**
 * `/reportar`: consentimiento → captura en vivo → revisión → recibo. El reporte se guarda en el
 * dispositivo ANTES del primer intento de red; el recibo dice si la base ya lo recibió. Sin sesión
 * persistida y con el CAPTCHA activo (DA-19), pide el token `anonimo` antes de crear la sesión anónima.
 * Con el aviso vigente aceptado (al prepararse o al aceptarlo), la cola se reestampa con él: lo guardado
 * con otro aviso se envía con este. Si la base rechaza el consentimiento de un envío, «Reportar otra»
 * vuelve a preparar la captura con el aviso vigente.
 * Con `PUBLIC_CAPTURA_GALERIA=demo` (DA-61) el paso de captura ofrece además «Subir desde galería»: la foto se completa
 * en `qx-captura-galeria` (chunk propio, `CARGAR_GALERIA` + `createComponent`) y vuelve como un disparo más, declarado
 * `via = galeria`. Un
 * reporte que ya tiene fotos de la cámara no ofrece la galería (el origen lo fija la foto principal). Sin la variable no
 * existe ni el botón ni el `<input type="file">`.
 */
@Component({
  selector: 'qx-reportar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AyudaVigilanciaModalComponent,
    BotonComponent,
    BotonGaleriaComponent,
    CaptchaComponent,
    EsqueletoComponent,
    EstadoVacioComponent,
    ColaPendientesComponent,
    ConsentimientoComponent,
    IndicadorPasosComponent,
    ReciboReporteComponent,
    RevisionReporteComponent,
    SelectorModoCapturaComponent,
    VigilanciaComponent,
    VisorCamaraComponent,
  ],
  template: `
    <section class="qx-container-narrow" data-testid="pantalla-reportar" [attr.data-paso]="paso()">
      <h1 class="qx-visually-hidden">Reportar una infracción de tránsito</h1>
      <qx-indicador-pasos [paso]="numeroPaso()" />
      <qx-cola-pendientes />
      <qx-captcha />

      @switch (paso()) {
        @case ('cargando') {
          <div aria-busy="true" data-testid="captura-cargando"><qx-esqueleto [lineas]="6" /></div>
        }
        @case ('error') {
          <qx-estado-vacio titulo="No pudimos preparar la captura" [frase]="errorCarga()?.mensaje ?? ''" data-testid="error-captura">
            <div accion class="accion-error">
              <qx-boton (pulsado)="preparar()">Intentar de nuevo</qx-boton>
              <span class="codigo">Código {{ errorCarga()?.codigo }}</span>
            </div>
          </qx-estado-vacio>
        }
        @case ('consentimiento') {
          @if (aviso(); as a) {
            <qx-consentimiento [aviso]="a" (aceptado)="aceptarConsentimiento($event.excluirFotosEntrenamiento)" />
          }
        }
        @case ('captura') {
          <h2 class="qx-visually-hidden">Captura</h2>
          <qx-selector-modo-captura [modo]="modoCaptura()" (cambio)="cambiarModo($event)" />
          @if (modoCaptura() === 'foto') {
            <qx-visor-camara
              [fotosTomadas]="fotos().length"
              [limite]="limite()"
              [miniatura]="fotos().at(-1)?.url ?? null"
              (disparo)="alDisparar($event)"
              (revisar)="paso.set('revision')"
            />
            @if (galeriaDisponible()) {
              <qx-boton-galeria class="galeria" (elegido)="abrirGaleria($event)" />
            }
            @if (fotos().length) {
              <qx-boton bloque class="revisar" [variante]="fotos().length >= limite() ? 'primaria' : 'secundaria'" testid="btn-revisar" (pulsado)="paso.set('revision')">
                Revisar y enviar ({{ fotos().length }})
              </qx-boton>
            }
          } @else {
            <div class="ayuda-vigilancia">
              <span class="resumen-vigilancia">Vigilancia · 15 min · 3 clips</span>
              <qx-ayuda-vigilancia-modal testid="ayuda-vigilancia" />
            </div>
            <qx-vigilancia [contexto]="contextoEnvioClips()" />
          }
        }
        @case ('galeria') {
          @if (cargaGaleria() === 'cargando') {
            <div aria-busy="true" data-testid="galeria-cargando"><qx-esqueleto [lineas]="6" /></div>
          } @else if (cargaGaleria() === 'error') {
            <qx-estado-vacio titulo="No pudimos abrir la galería" frase="Revisa tu conexión e inténtalo de nuevo." data-testid="error-galeria-carga">
              <div accion><qx-boton (pulsado)="cerrarGaleria()">Volver a la cámara</qx-boton></div>
            </qx-estado-vacio>
          }
        }
        @case ('revision') {
          <qx-revision-reporte
            [fotos]="fotos()"
            [limite]="limite()"
            [enviando]="enviando()"
            [excluirPorDefecto]="consentimiento()?.excluir_fotos_entrenamiento ?? false"
            (quitar)="quitarFoto($event)"
            (otraFoto)="paso.set('captura')"
            (enviar)="enviar($event)"
          />
        }
        @case ('recibo') {
          @if (recibo(); as r) {
            <qx-recibo-reporte [recibo]="r" (otro)="reportarOtra()" />
          }
        }
      }
      <!-- Paso de galería (modo demo): se crea aquí con import() y createComponent, solo al elegir un archivo. -->
      <ng-container #anclaGaleria />
      <p class="qx-visually-hidden" aria-live="polite">{{ anuncio() }}</p>
    </section>
  `,
  styles: `
    :host { display: block; }
    .revisar, .galeria { margin-top: var(--qx-space-4); }
    .accion-error { display: flex; flex-direction: column; align-items: center; gap: var(--qx-space-2); }
    .codigo { font-family: var(--qx-font-mono); font-size: var(--qx-size-sm); color: var(--qx-text-muted); }
    qx-selector-modo-captura { display: block; margin-bottom: var(--qx-space-3); }
    .ayuda-vigilancia { display: flex; align-items: center; justify-content: center; gap: var(--qx-space-2); margin: 0 0 var(--qx-space-2); }
    .resumen-vigilancia { color: var(--qx-text-muted); font-size: var(--qx-size-sm); }
  `,
})
export class ReportarComponent {
  private readonly sesion = inject(SesionService);
  private readonly consentimientos = inject(ConsentimientoService);
  private readonly cola = inject(ColaOfflineService);
  private readonly colaClips = inject(ColaClipsService);
  private readonly gps = inject(GpsService);
  private readonly imagen = inject(ImagenService);
  private readonly huella = inject(HuellaService);
  private readonly huellaDispositivo = signal('');
  private readonly modoGaleria = inject(MODO_GALERIA);
  private readonly cargarGaleria = inject(CARGAR_GALERIA);
  private readonly cargarTestimonio = inject(CARGAR_TESTIMONIO);
  /** Medición anónima del embudo (solo con permiso; nunca cambia el flujo). */
  private readonly medicion = inject(PUERTO_MEDICION);
  private readonly anclaGaleria = viewChild.required('anclaGaleria', { read: ViewContainerRef });
  private galeriaRef: ComponentRef<ComponenteGaleria> | null = null;
  private testimonioRef: ComponentRef<ComponenteTestimonio> | null = null;
  private readonly captcha = viewChild(CaptchaComponent);
  private readonly pedirToken = pedidorCaptcha(() => this.captcha());

  protected readonly paso = signal<Paso>('cargando');
  /** Modo de captura del paso `captura`: no muta las fotos ni el consentimiento al cambiar. */
  protected readonly modoCaptura = signal<ModoCaptura>('foto');
  protected readonly aviso = signal<AvisoLegal | null>(null);
  protected readonly consentimiento = signal<ConsentimientoGuardado | null>(null);
  /** El último envío volvió rechazado por consentimiento: «Reportar otra» prepara de nuevo la captura. */
  private avisoRechazado = false;
  protected readonly fotos = signal<readonly FotoCapturada[]>([]);
  protected readonly enviando = signal(false);
  protected readonly recibo = signal<Recibo | null>(null);
  protected readonly errorCarga = signal<{ mensaje: string; codigo: string } | null>(null);
  protected readonly anuncio = signal('');
  /** Carga del paso de galería (modo demo): el chunk se pide al elegir el primer archivo. */
  protected readonly cargaGaleria = signal<'inactiva' | 'cargando' | 'lista' | 'error'>('inactiva');

  protected readonly limite = computed(() => this.imagen.limites().max_fotos);
  protected readonly numeroPaso = computed(() => NUMERO_PASO[this.paso()] ?? 1);
  /** Galería solo en modo demo, con cupo y sin fotos de la cámara en el reporte (la vía la fija la foto principal). */
  protected readonly galeriaDisponible = computed(() => {
    const fotos = this.fotos();
    return this.modoGaleria === 'demo' && fotos.length < this.limite() && (fotos.length === 0 || fotos[0]?.metadatos?.via === 'galeria');
  });
  /**
   * Contexto del envío de clips en modo Vigilancia: sesión, aviso vigente y posición del GPS. Sin posición no
   * hay envío (el contrato exige `ubicacion`); la revisión queda solo local.
   */
  protected readonly contextoEnvioClips = computed<ContextoEnvioClip | null>(() => this.contextoEnvio('live'));
  /** Contexto del envío del video de galería (Testimonio): mismo pipeline, `origen_captura = galeria`. */
  protected readonly contextoEnvioGaleria = computed<ContextoEnvioClip | null>(() => this.contextoEnvio('galeria'));

  constructor() {
    this.medicion.registrar({ tipo: 'captura', paso: 'abrir' });
    this.cola.iniciar();
    void this.huella.huella().then((h) => this.huellaDispositivo.set(h));
    void this.colaClips.refrescar();
    void this.imagen.cargarLimites();
    void this.preparar();
    inject(DestroyRef).onDestroy(() => this.liberar(this.fotos()));
  }

  protected async preparar(): Promise<void> {
    this.paso.set('cargando');
    this.errorCarga.set(null);
    let uid: string;
    try {
      await this.sesion.listo();
      const token = await this.pedirToken('anonimo', { tieneSesion: this.sesion.tieneSesion() });
      uid = await this.sesion.asegurarSesion(token);
    } catch (e) {
      const captcha = traducirErrorCaptcha(e);
      if (captcha) this.fallarCarga(captcha.mensajeHumano, captcha.codigo);
      else this.fallarCarga('Necesitas conexión para empezar tu primer reporte. Conéctate e inténtalo de nuevo.', 'SES-INI');
      return;
    }
    try {
      const aviso = await this.consentimientos.cargarVigente();
      this.aviso.set(aviso);
      // El consentimiento es de la sesión que lo aceptó: otra persona en este dispositivo vuelve a ver el aviso.
      if (this.consentimientos.estaAceptado(aviso, uid)) {
        const guardado = this.consentimientos.guardado(uid);
        this.consentimiento.set(guardado);
        // El aviso vigente llegó del servidor y ya está aceptado: lo guardado con otro aviso se reestampa con este.
        if (guardado) this.reconsentirCola(guardado);
        this.paso.set('captura');
      } else {
        this.paso.set('consentimiento');
      }
    } catch (e) {
      const guardado = this.consentimientos.guardado(uid);
      if (e instanceof ErrorConsentimiento && e.codigo === 'CON-RED' && guardado) {
        // Sin red pero con un consentimiento aceptado: se captura y la base lo validará al enviar. Sin el aviso vigente
        // no se sabe cuál vale, así que la cola no se reestampa.
        this.consentimiento.set(guardado);
        this.paso.set('captura');
        return;
      }
      const error = e instanceof ErrorConsentimiento ? e : new ErrorConsentimiento('CON-RED');
      this.fallarCarga(error.mensajeHumano, error.codigo);
    }
  }

  protected aceptarConsentimiento(excluirFotosEntrenamiento = false): void {
    const aviso = this.aviso();
    const uid = this.sesion.uid();
    if (!aviso) return;
    if (!uid) {
      void this.preparar();
      return;
    }
    const registro = this.consentimientos.aceptar(aviso, uid, excluirFotosEntrenamiento);
    this.consentimiento.set(registro);
    this.medicion.registrar({ tipo: 'captura', paso: 'aviso_aceptado' });
    this.reconsentirCola(registro);
    this.paso.set('captura');
  }

  /**
   * Reestampa la cola con el consentimiento del aviso vigente (`ColaOfflineService.reconsentir`) y, si cambió alguna
   * entrada, la envía sin esperar el backoff. Si la cola falla, lo guardado sigue en el dispositivo y se reestampa la
   * próxima vez que se prepare la captura.
   */
  private reconsentirCola(registro: Pick<ConsentimientoGuardado, 'aviso_legal_id' | 'sha256' | 'excluir_fotos_entrenamiento'>): void {
    void this.cola
      .reconsentir(registro.aviso_legal_id, registro.sha256, registro.excluir_fotos_entrenamiento)
      .then((n) => {
        if (n) void this.cola.procesar({ ignorarEspera: true });
      })
      .catch(() => undefined);
  }

  /**
   * Contexto de envío del clip (Vigilancia `live` o galería `galeria`): sesión + aviso vigente + GPS. La elección de
   * excluir las fotos del entrenamiento se estampa desde el consentimiento (el clip no tiene paso de revisión).
   */
  private contextoEnvio(origen: 'live' | 'galeria'): ContextoEnvioClip | null {
    const consentimiento = this.consentimiento();
    const uid = this.sesion.uid();
    const pos = this.gps.posicion();
    if (!consentimiento || !uid || !pos) return null;
    return {
      uid,
      aviso_legal_id: consentimiento.aviso_legal_id,
      consentimiento_hash: consentimiento.sha256,
      fingerprint: this.huellaDispositivo(),
      ubicacion: { lat: pos.lat, lon: pos.lon },
      precision_m: pos.precision_m,
      capturado_en: new Date().toISOString(),
      origen_captura: origen,
      ...(consentimiento.excluir_fotos_entrenamiento && { excluir_fotos_entrenamiento: true }),
    };
  }

  /** Un video de galería se confirmó recibido como reporte: se anuncia sin prometer procesamiento. */
  private alRecibirVideoGaleria(r: { readonly reporte_id: string; readonly numero_expediente?: string }): void {
    this.anuncio.set(`Recibimos tu reporte${r.numero_expediente ? `. Número de expediente ${r.numero_expediente}` : ''}`);
  }

  /** Cambia el modo visible sin tocar las fotos ya tomadas ni el consentimiento. */
  protected cambiarModo(modo: ModoCaptura): void {
    if (modo === this.modoCaptura()) return;
    this.modoCaptura.set(modo);
    // El envío de clips exige ubicación: el GPS solo se observa mientras Vigilancia está activa.
    if (modo === 'vigilancia') this.gps.iniciar();
    else this.gps.detener();
    this.anuncio.set(modo === 'foto' ? 'Modo Foto activo' : 'Modo Vigilancia activo');
  }

  protected async alDisparar(disparo: DisparoVisor): Promise<void> {
    const foto: FotoCapturada = {
      ...disparo,
      evidencia_id: crypto.randomUUID(),
      sha256: await sha256Hex(disparo.imagen.blob),
      url: URL.createObjectURL(disparo.imagen.blob),
    };
    this.fotos.update((fotos) => [...fotos, foto]);
    const n = this.fotos().length;
    this.anuncio.set(`Foto ${n} de ${this.limite()} tomada`);
    if (disparo.metadatos?.via !== 'galeria') {
      this.medicion.registrar({ tipo: 'captura', paso: 'foto_tomada' });
      this.medicion.registrar({ tipo: 'captura', paso: disparo.objetivo ? 'vehiculo_detector' : 'vehiculo_manual' });
    }
    if (n >= this.limite()) this.paso.set('revision');
  }

  /**
   * «Subir desde galería» (modo demo): carga el paso de galería con `import()`, lo crea en el ancla con el archivo y
   * escucha sus salidas. La foto que devuelve entra como un disparo más; «Volver a la cámara» lo cierra sin fotos.
   */
  protected async abrirGaleria(archivo: File): Promise<void> {
    if (!this.galeriaDisponible()) return;
    if (await this.esVideoTestimonioArchivo(archivo)) {
      await this.abrirTestimonio(archivo);
      return;
    }
    this.destruirGaleria();
    this.paso.set('galeria');
    this.cargaGaleria.set('cargando');
    try {
      const tipo = await this.cargarGaleria();
      if (this.paso() !== 'galeria') return;
      const ref = this.anclaGaleria().createComponent(tipo);
      ref.setInput('archivo', archivo);
      ref.instance.lista.subscribe((disparo) => void this.alElegirGaleria(disparo));
      ref.instance.cancelar.subscribe(() => this.cerrarGaleria());
      this.galeriaRef = ref;
      this.cargaGaleria.set('lista');
    } catch {
      this.cargaGaleria.set('error');
    }
  }

  /** Carga el paso de Testimonio con `import()` (chunk propio) y escucha sus salidas. Nunca entra en la cola. */
  private async abrirTestimonio(archivo: File): Promise<void> {
    this.destruirGaleria();
    this.paso.set('galeria');
    this.cargaGaleria.set('cargando');
    try {
      const tipo = await this.cargarTestimonio();
      if (this.paso() !== 'galeria') return;
      const ref = this.anclaGaleria().createComponent(tipo);
      ref.setInput('archivo', archivo);
      ref.setInput('contexto', this.contextoEnvioGaleria());
      ref.instance.cancelar.subscribe(() => this.cerrarGaleria());
      ref.instance.elegirOtro.subscribe((nuevo) => ref.setInput('archivo', nuevo));
      ref.instance.enviado.subscribe((r) => this.alRecibirVideoGaleria(r));
      this.testimonioRef = ref;
      this.cargaGaleria.set('lista');
    } catch {
      this.cargaGaleria.set('error');
    }
  }

  /**
   * Bifurcación por MIME real: una imagen conocida por cabecera va al flujo de galería de fotos; un video (WebM/MP4/
   * QuickTime por cabecera, o declarado como video) va a Testimonio. Cualquier otro archivo cae al flujo de galería
   * existente, que ya lo rechaza con `GAL-FORMATO` sin perder las fotos.
   */
  private async esVideoTestimonioArchivo(archivo: File): Promise<boolean> {
    try {
      const cabecera = new Uint8Array(await archivo.slice(0, 16).arrayBuffer());
      if (detectarMime(cabecera, archivo.type ?? '')) return false;
      return detectarMimeVideo(cabecera) !== null || esVideoTestimonio(archivo.type ?? '');
    } catch {
      return esVideoTestimonio(archivo.type ?? '');
    }
  }

  protected async alElegirGaleria(disparo: DisparoVisor): Promise<void> {
    await this.alDisparar(disparo);
    this.destruirGaleria();
    this.paso.set('revision');
    this.anuncio.set(`Foto de galería añadida. Foto ${this.fotos().length} de ${this.limite()}`);
  }

  protected cerrarGaleria(): void {
    this.destruirGaleria();
    this.paso.set('captura');
  }

  private destruirGaleria(): void {
    this.galeriaRef?.destroy();
    this.galeriaRef = null;
    this.testimonioRef?.destroy();
    this.testimonioRef = null;
    this.cargaGaleria.set('inactiva');
  }

  protected quitarFoto(evidenciaId: string): void {
    const quitada = this.fotos().filter((f) => f.evidencia_id === evidenciaId);
    this.liberar(quitada);
    this.fotos.update((fotos) => fotos.filter((f) => f.evidencia_id !== evidenciaId));
    this.anuncio.set('Foto quitada');
    if (!this.fotos().length) this.paso.set('captura');
  }

  protected async enviar(revision: DatosRevision): Promise<void> {
    const consentimiento = this.consentimiento();
    const fotos = this.fotos();
    if (!consentimiento || !fotos.length || this.enviando()) return;
    this.enviando.set(true);
    try {
      const uid = this.sesion.uid() ?? (await this.sesion.asegurarSesion());
      if (consentimiento.uid !== uid) {
        // La sesión cambió durante la captura (otra cuenta u otra pestaña): el consentimiento aceptado no es de ella.
        this.enviando.set(false);
        this.consentimiento.set(null);
        void this.preparar();
        return;
      }
      const reporte_id = crypto.randomUUID();
      const { payload, blobs } = construirPayload({
        reporte_id,
        uid,
        fotos,
        consentimiento,
        fingerprint: await this.huella.huella(),
        revision,
      });
      await this.cola.encolar({ reporte_id, uid, payload, blobs });

      const resumen = await this.cola.procesar({ ignorarEspera: true });
      const confirmado = resumen.enviados.find((r) => r.reporte_id === reporte_id);
      const error = resumen.errores.find((x) => x.reporte_id === reporte_id)?.error;
      this.avisoRechazado = error?.tipo === 'consentimiento';
      this.medicion.registrar({ tipo: 'captura', paso: confirmado ? 'envio_directo' : 'envio_en_cola' });
      if (error && error.tipo !== 'red') this.medicion.registrar({ tipo: 'error', codigo: error.codigo });
      this.recibo.set({
        reporte_id,
        envio: confirmado ? 'enviado' : 'pendiente',
        estado: confirmado?.estado ?? null,
        recibido_en: confirmado?.recibido_en ?? null,
        numero_expediente: confirmado?.numero_expediente ?? null,
        fotos: fotos.length,
        precision_m: payload.precision_gps_m ?? null,
        aviso: error && error.tipo !== 'red' ? `${error.mensajeHumano} Código ${error.codigo}.` : null,
        ...(payload.origen_captura === 'galeria' && { galeria: true }),
      });
      this.liberar(fotos);
      this.fotos.set([]);
      this.paso.set('recibo');
      this.anuncio.set(
        confirmado
          ? `Recibimos tu reporte${confirmado.numero_expediente ? `. Número de expediente ${confirmado.numero_expediente}` : ''}`
          : 'Guardado en tu dispositivo. Se enviará cuando haya conexión.',
      );
    } catch {
      this.anuncio.set('No pudimos guardar tu reporte en este dispositivo. Inténtalo de nuevo.');
    } finally {
      this.enviando.set(false);
    }
  }

  protected reportarOtra(): void {
    this.recibo.set(null);
    if (this.avisoRechazado) {
      // La base no aceptó el consentimiento de esta captura: el aviso vigente cambió. Se prepara de nuevo (aviso nuevo
      // o, si ya está aceptado, reestampa de la cola) en vez de capturar otra vez con el anterior.
      this.avisoRechazado = false;
      void this.preparar();
      return;
    }
    this.paso.set('captura');
  }

  private fallarCarga(mensaje: string, codigo: string): void {
    this.errorCarga.set({ mensaje, codigo });
    this.paso.set('error');
    this.medicion.registrar({ tipo: 'error', codigo });
  }

  private liberar(fotos: readonly FotoCapturada[]): void {
    for (const f of fotos) URL.revokeObjectURL(f.url);
  }
}
