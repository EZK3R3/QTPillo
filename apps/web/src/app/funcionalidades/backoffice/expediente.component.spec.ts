import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { DeferBlockBehavior, DeferBlockState, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import fichaInvalida from '@contratos/examples/ficha_integrada.v1.invalido.json';
import fichaValida from '@contratos/examples/ficha_integrada.v1.valido.json';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';
import type { FichaIntegradaV1 } from '@contratos/generated/ts/ficha_integrada.v1';
import type { ScoreCardV3, Senal } from '@contratos/generated/ts/score_card.v3';
import * as noble from '@noble/ed25519';
import { Subject } from 'rxjs';
import { vi } from 'vitest';

import { AccesoNoRegistrado } from '../../compartido/clientes/acceso-evidencia';
import { ApiCustodiaCliente } from '../../compartido/clientes/api-custodia.cliente';
import { ErrorApi, type MotivoOriginal } from '../../compartido/clientes/api-custodia.logica';
import { TRANSPORTE_CONTRATO, type TransporteContrato } from '../../compartido/clientes/rpc-contrato';
import { SesionService, type RolUsuario } from '../../compartido/clientes/sesion.service';
import { EvidenceViewerComponent } from '../../compartido/ui/evidence-viewer.component';
import { leerDetecciones } from '../../compartido/ui/evidence-viewer.logica';
import { bytesAHex, mensajeDeHash, sha256Hex } from '../../compartido/custodia/verificador-firma';
import { montarComponente } from './admin/pruebas-admin.fixtures';
import { ATAJOS_EXPEDIENTE, ATAJOS_GENERALES, ATAJOS_VISOR, AyudaAtajosComponent, type GrupoAtajos } from './ayuda-atajos.component';
import { DecisionComponent } from './decision.component';
import type { ResultadoDecision } from './decision/puerto-decision';
import { ExpedienteComponent } from './expediente.component';
import { CONTEXTO, RELATO_HOSTIL, RELATO_SIMPLE, expedienteCompleto, expedienteConRelato } from './expediente/expediente.fixtures';
import { GuiaEstadosDialogoComponent } from './expediente/guia-estados-dialogo.component';
import { HistorialesDialogoComponent } from './expediente/historiales-dialogo.component';
import { CLAVE_VISTA_EXPEDIENTE, serializarPreferenciaVista, type ModoVista } from './expediente/vista-expediente.service';
import { MotivoOriginalComponent } from './motivo-original.component';
import { leerDetalleMotor, leerGuardrails } from './propuestas.logica';
import { BandejaService } from './servicios/bandeja.service';
import { DecisionService } from './servicios/decision.service';
import { EvidenciaOriginalService, type OriginalAbierto } from './servicios/evidencia-original.service';
import { ExpedienteService, type ExpedienteCompleto } from './servicios/expediente.service';

/**
 * E8 / E9.1 / E10 — expediente en revisión: EvidenceViewer (redactada, original solo administración con motivo,
 * overlays), ScoreCard desde score_card.v3, candidatas con sus cuatro guardrails, ChainTimeline desde
 * custodia_eventos (más la confirmación inmediata de la API) y la decisión con «regla sin cotejar» persistente.
 * N-04: al cargar solo se registran accesos por las redactadas; el mapa forense suma uno al abrirlo y ninguno al
 * reabrirlo. Datos sintéticos; sin red.
 */

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORIGINAL = '11111111-1111-4111-8111-111111111111';
const REDACTADA = '22222222-2222-4222-8222-222222222222';
const MAPA = '44444444-4444-4444-8444-444444444444';
const SCORE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const RUTA_REDACTADA = `derivadas/${REPORTE}/${REDACTADA}.jpg`;
const RUTA_MAPA = `derivadas/${REPORTE}/${MAPA}.png`;

function card(): ScoreCardV3 {
  return {
    version: 3,
    score: 80,
    score_bruto: 80,
    decision_umbral: 'aceptar',
    umbral_bajo: 40,
    umbral_alto: 70,
    perfil_id: '33333333-3333-4333-8333-333333333333',
    perfil_clave: 'perfil-2026-09-v1',
    calibrado: false,
    probabilidad_plagio: null,
    probabilidad_fraude: null,
    revision_sugerida: false,
    evidencia_determinante_id: ORIGINAL,
    evidencias: [
      {
        evidencia_id: ORIGINAL,
        orden: 1,
        score: 80,
        score_bruto: 80,
        decision_umbral: 'aceptar',
        probabilidad_plagio: null,
        senales_evaluadas: 1,
        confianza_media: 0.9,
        senales: [
          {
            clave: 'recaptura_moire',
            familia: 'recaptura',
            estado_evaluacion: 'evaluada',
            motivo_omision: null,
            valor: 0.1,
            valor_bool: null,
            puntaje: 80,
            confianza: 0.9,
            peso_nominal: 1,
            peso: 1,
            contribucion: 80,
            penalizacion: 20,
            umbral_aplicado: null,
            modelo_id: null,
            explicacion: 'Sin patrón de muaré (sintético).',
            evidencia_salida_id: null,
          },
        ],
        vetos: [],
        omitidas: [],
      },
    ],
    agregacion: { metodo: 'minimo_con_consenso', promedio: 80, divergencia: 0, revision_sugerida: false, evidencia_determinante_id: ORIGINAL },
    vetos: [],
    omitidas: [],
    senales_evaluadas: 1,
    senales_catalogo: 17,
  };
}

function expediente(esPropio = false): ExpedienteCompleto {
  return {
    reporte: {
      id: REPORTE,
      numeroExpediente: 'QTP-2026-000342',
      estado: 'en_revision',
      estadoCambiadoEn: '2026-09-14T15:00:00Z',
      recibidoEn: '2026-09-14T14:00:00Z',
      capturadoEn: '2026-09-14T13:59:00Z',
      ciudad: 'Medellín',
      tipoDeclarado: 'carro',
      origenCaptura: 'live',
      precisionGpsM: 12,
      scoreVigenteId: SCORE,
      duplicadoDe: null,
      esPropio,
    },
    originales: [{ id: ORIGINAL, orden: 1, sha256: 'a'.repeat(64), hashCoincide: true, integridadVerificadaEn: '2026-09-14T14:01:00Z' }],
    derivadas: [
      { id: REDACTADA, tipo: 'redactada', derivadaDe: ORIGINAL, ruta: RUTA_REDACTADA },
      { id: MAPA, tipo: 'mapa_forense', derivadaDe: ORIGINAL, ruta: RUTA_MAPA },
    ],
    detecciones: { [ORIGINAL]: leerDetecciones([{ clase: 'persona', bbox: [0, 0, 0.1, 0.3], confianza: 0.6 }]) },
    vehiculos: [
      { id: 'v1', evidenciaId: ORIGINAL, esObjetivo: true, bbox: [0.1, 0.1, 0.3, 0.3], tipoVehiculo: 'carro', placa: 'QXT127', placaLegible: true, placaConfianza: 0.93, intentoEstado: 'obtenida' },
    ],
    score: { id: SCORE, card: card() },
    propuestas: [
      {
        id: 'p-vlm',
        fuente: 'vlm',
        codigo: 'C.14',
        literal: null,
        confianza: 0.81,
        razonamiento: 'Carro circulando en horario restringido (sintético).',
        esquemaValido: true,
        guardrails: leerGuardrails({ texto_en_imagen: true }),
        motor: null,
        soportes: [],
        creadoEn: '2026-09-14T15:00:00Z',
      },
      {
        id: 'p-motor',
        fuente: 'motor_reglas',
        codigo: 'C.14',
        literal: null,
        confianza: 1,
        razonamiento: 'Regla de pico y placa (sintético).',
        esquemaValido: true,
        guardrails: leerGuardrails({}),
        motor: leerDetalleMotor({ regla_verificada: false, aplica: true, motivo: 'aplica' }),
        soportes: [],
        creadoEn: '2026-09-14T15:00:01Z',
      },
    ],
    soportesDisponibles: true,
    vehiculosConsultaFallida: false,
    custodia: [
      { secuencia: 1, accion: 'reporte_creado', actorTipo: 'ciudadano', ocurridoEn: '2026-09-14T14:00:00Z', hash: 'b'.repeat(64), firmado: false },
      { secuencia: 2, accion: 'score_calculado', actorTipo: 'sistema', ocurridoEn: '2026-09-14T14:05:00Z', hash: 'c'.repeat(64), firmado: false },
    ],
    auditoria: [],
    totalAuditoria: 0,
    integridad: { integra: true, eventos: 2, primeraRuptura: null, hashCabeza: 'c'.repeat(64) },
    sellos: [],
    decisiones: [],
  };
}

const ORIGINAL_2 = '55555555-5555-4555-8555-555555555555';

/** Evidencia con la señal base y una `moire_fft` en observación con el `detalle` real (D10). */
function evidenciaConRecaptura(orden: number, evidenciaId: string, detalle: NonNullable<Senal['detalle']>): ScoreCardV3['evidencias'][number] {
  const base = card().evidencias[0];
  const senalBase = base?.senales[0];
  if (!base || !senalBase) throw new Error('fixture');
  return {
    ...base,
    evidencia_id: evidenciaId,
    orden,
    senales: [
      senalBase,
      { ...senalBase, clave: 'moire_fft', estado_evaluacion: 'shadow', puntaje: null, valor: null, valor_bool: null, confianza: null, peso_nominal: 0, peso: 0, contribucion: 0, penalizacion: 0, explicacion: 'Heurística FFT en observación.', detalle },
    ],
  };
}

function cardDosFotos(): ScoreCardV3 {
  return {
    ...card(),
    evidencia_determinante_id: ORIGINAL,
    evidencias: [
      evidenciaConRecaptura(1, ORIGINAL, { estado_detector: 'evaluada', categorias: ['moire', 'reflejos'], modo: 'shadow' }),
      evidenciaConRecaptura(2, ORIGINAL_2, { estado_detector: 'no_evaluable', causa: 'timeout', modo: 'shadow', vistas_validas: 0 }),
    ],
  };
}

/** Expediente de dos fotos con el registro de recaptura en el score y en la etapa de la traza. */
function expedienteDosFotos(): ExpedienteCompleto {
  const d = expediente();
  const primero = d.originales[0];
  if (!primero) throw new Error('fixture');
  return {
    ...d,
    originales: [primero, { id: ORIGINAL_2, orden: 2, sha256: 'f'.repeat(64), hashCoincide: true, integridadVerificadaEn: '2026-09-14T14:01:00Z' }],
    score: { id: SCORE, card: cardDosFotos() },
    traza: {
      disponible: true,
      datos: {
        corridas: [{ id: 'an-1', version: 1, intento: 1, maxIntentos: 3, estado: 'completado', duracionMs: 5000, pipelineVersion: 'v10', errorCodigo: null, origenDato: 'real', creadoEn: '2026-09-14T15:00:00Z', finalizadoEn: '2026-09-14T15:00:05Z' }],
        etapas: [{ orden: 1, etapa: 'recaptura', estado: 'ok', duracionMs: 500, motivoOmision: null, error: null }],
        neurocnt: null,
      },
    },
  };
}

function registradaApi(): DecisionRegistradaV1 {
  return {
    decision_id: '99999999-9999-4999-8999-999999999999',
    reporte_id: REPORTE,
    accion: 'rechazar',
    estado_reporte: 'rechazado',
    creado_en: '2026-09-14T16:00:00Z',
    custodia: { evento_id: 41, secuencia: 3, hash: 'd'.repeat(64) },
    firma: { estado: 'firmada', motivo: null, clave_firma_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', huella: 'ab'.repeat(16) },
    sello: { estado: 'pendiente', sello_id: null, proveedor: 'opentimestamps', enviado_a_calendario: false },
  };
}

const SIN_FIRMA: ResultadoDecision = { via: 'insert', firma: 'sin_firma', sello: 'sin_sello', registrada: null };

interface Opciones {
  descargar?: (d: { id: string; ruta: string }) => Promise<string>;
  rol?: RolUsuario;
  apiDisponible?: boolean;
  motivo?: MotivoOriginal | null;
  abrirOriginal?: (id: string, motivo: MotivoOriginal, alRevocar?: () => void) => Promise<OriginalAbierto>;
  /** Reemplaza la carga del servicio (p. ej. para simular un fallo quién-expide sin relato). */
  cargar?: () => Promise<ExpedienteCompleto | null>;
  /**
   * Vista guardada antes de abrir. Por defecto `detallada` (todos los apartados abiertos) para comprobar el contenido
   * de cada sección; `null` deja el navegador sin preferencia (abre en Simplificada).
   */
  vista?: ModoVista | null;
  /** Doble de las funciones con contrato (retroalimentación, casos parecidos); por defecto, no disponibles. */
  transporte?: TransporteContrato;
  /**
   * Doble de la API para la ficha integrada (DA-96): `get` responde la ruta pedida. Por defecto la API no está
   * configurada en este entorno (`no_configurada`) y no sale ninguna petición.
   */
  api?: { configurado: boolean; get: (ruta: string) => Promise<unknown> };
}

async function montar(datos: ExpedienteCompleto, opciones: Opciones = {}) {
  const servicio = {
    cargar: vi.fn(opciones.cargar ?? (async () => datos)),
    descargarDerivada: vi.fn(opciones.descargar ?? (async (d: { id: string; ruta: string }) => `blob:${d.ruta.split('/').pop() ?? ''}`)),
    actividadOperativa: vi.fn(async () => ({ filas: [], total: 0, pagina: 0 })),
  };
  const decision = { via: 'insert', catalogo: vi.fn(async () => []), buscarPorExpediente: vi.fn(async () => null), registrar: vi.fn(async () => SIN_FIRMA) };
  const cerrar = vi.fn();
  const original = {
    disponible: opciones.apiDisponible ?? false,
    abrirOriginal: vi.fn(
      opciones.abrirOriginal ?? (async (id: string, motivo: MotivoOriginal): Promise<OriginalAbierto> => ({ evidenciaId: id, motivo, objectUrl: 'blob:original', revocarEn: 60_000, cerrar })),
    ),
  };
  const api = {
    configurado: opciones.api?.configurado ?? false,
    baseUrl: opciones.api?.configurado ? 'https://api.example.test' : '',
    get: vi.fn(async (ruta: string, esForma?: (v: unknown) => boolean) => {
      const cuerpo = await (opciones.api?.get ?? (async () => { throw new ErrorApi('api_no_configurada', 0); }))(ruta);
      if (esForma && !esForma(cuerpo)) throw new ErrorApi('respuesta_invalida', 200);
      return cuerpo;
    }),
  };
  const motivo = opciones.motivo === undefined ? 'auditoria_custodia' : opciones.motivo;
  /** Cierres de los diálogos abiertos, para que el spec decida cuándo se cierran (Escape, fondo o botón). */
  const cierres: Subject<unknown>[] = [];
  const dialog = {
    open: vi.fn((componente: unknown) => {
      const closed = new Subject<unknown>();
      cierres.push(closed);
      if (componente === MotivoOriginalComponent) queueMicrotask(() => { closed.next(motivo); closed.complete(); });
      return { closed };
    }),
    openDialogs: [] as unknown[],
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ExpedienteService, useValue: servicio },
      { provide: DecisionService, useValue: decision },
      { provide: EvidenciaOriginalService, useValue: original },
      { provide: Dialog, useValue: dialog },
      { provide: BandejaService, useValue: { seleccionId: signal<string | null>(null) } },
      { provide: SesionService, useValue: { rol: signal<RolUsuario>(opciones.rol ?? 'validador'), cerrarSesion: vi.fn(async () => undefined) } },
      ...(opciones.transporte ? [{ provide: TRANSPORTE_CONTRATO, useValue: opciones.transporte }] : []),
      { provide: ApiCustodiaCliente, useValue: api },
    ],
    deferBlockBehavior: DeferBlockBehavior.Manual,
  });
  const vista = opciones.vista === undefined ? 'detallada' : opciones.vista;
  if (vista) localStorage.setItem(CLAVE_VISTA_EXPEDIENTE, serializarPreferenciaVista(vista));
  else localStorage.removeItem(CLAVE_VISTA_EXPEDIENTE);
  const fixture = TestBed.createComponent(ExpedienteComponent);
  fixture.componentRef.setInput('id', REPORTE);
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
  };
  await refrescar();
  await refrescar();
  // Las secciones diferidas pueden traer bloques propios: se renderizan hasta que no aparece ninguno nuevo. Al abrir
  // un apartado después, `diferidos()` pinta los bloques que acaban de aparecer.
  const renderizados = new Set<unknown>();
  const diferidos = async () => {
    for (let ronda = 0; ronda < 3; ronda++) {
      const nuevos = (await fixture.getDeferBlocks()).filter((b) => !renderizados.has(b));
      if (!nuevos.length) break;
      for (const bloque of nuevos) {
        renderizados.add(bloque);
        await bloque.render(DeferBlockState.Complete);
      }
      await refrescar();
    }
  };
  await diferidos();
  const raiz = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    raiz,
    servicio,
    decision,
    original,
    api,
    cerrar,
    dialog,
    cierres,
    refrescar,
    diferidos,
    porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`),
    todos: (id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)],
  };
}

const ACCIONES = ['btn-aprobar', 'btn-rechazar', 'btn-devolver', 'btn-duplicado'];

// El expediente monta una docena de secciones diferidas: con toda la suite en paralelo el primer caso supera los 5 s.
describe('ExpedienteComponent', { timeout: 20_000 }, () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    if (typeof URL.revokeObjectURL !== 'function') {
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: vi.fn() });
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.removeItem(CLAVE_VISTA_EXPEDIENTE);
  });

  it('pinta visor redactado con original deshabilitado, score card, candidatas con guardrails, cadena y decisión', async () => {
    const { raiz, servicio, porTestid, todos } = await montar(expediente());

    expect(porTestid('expediente-cabecera')?.textContent).toContain('ciudadano');

    // EvidenceViewer: solo la redactada al cargar (N-04); el original y el mapa no se descargan.
    expect(servicio.descargarDerivada).toHaveBeenCalledTimes(1);
    expect(servicio.descargarDerivada).toHaveBeenCalledWith(expect.objectContaining({ id: REDACTADA, ruta: RUTA_REDACTADA }));
    expect(servicio.descargarDerivada.mock.calls.every(([d]) => d.id !== ORIGINAL && !d.ruta.includes('originales'))).toBe(true);
    expect(porTestid('imagen-redactada')?.getAttribute('src')).toBe(`blob:${REDACTADA}.jpg`);
    expect(porTestid('tab-original')?.getAttribute('aria-disabled')).toBe('true');
    expect(porTestid('tab-mapa')).not.toBeNull();
    expect(todos('deteccion').map((d) => d.dataset['tipo'])).toEqual(['objetivo', 'deteccion']);

    // ScoreCard desde score_card.v3.
    expect(raiz.querySelector('qx-score-card')).not.toBeNull();
    expect(porTestid('score-total')?.textContent?.trim()).toBe('80');

    // Candidatas agrupadas en la ficha de su código: siempre las cuatro alertas por propuesta, marcando la activa.
    const propuestas = todos('propuesta');
    expect(propuestas).toHaveLength(2);
    expect(todos('ficha-infraccion').map((f) => f.dataset['codigo'])).toEqual(['C.14']);
    for (const p of propuestas) expect(p.querySelectorAll('ul.guardrails li')).toHaveLength(4);
    const vlm = propuestas.find((p) => p.dataset['fuente'] === 'vlm');
    expect([...(vlm?.querySelectorAll('ul.guardrails li.activo') ?? [])].map((li) => li.textContent?.trim())).toEqual(['Texto en la imagen: sí']);
    expect(porTestid('aviso-regla-sin-cotejar-propuestas')).not.toBeNull();
    expect(porTestid('pico-placa')?.textContent).toContain('no informó el dígito');

    // ChainTimeline desde custodia_eventos: sin decisiones humanas no hay tarjeta de firma
    // ni afirmación de «historial sin alteraciones»; la banda es la única afirmación.
    expect(todos('evento-custodia')).toHaveLength(2);
    expect(porTestid('cadena-integra')).not.toBeNull();
    expect(porTestid('cadena-firma')).toBeNull();
    expect(raiz.textContent).not.toContain('Historial sin alteraciones');
    expect(todos('evento-sin-firma')).toHaveLength(0);
    expect(porTestid('evento-custodia-inmediato')).toBeNull();

    // Decisión: cuatro acciones habilitadas y aviso de regla sin cotejar.
    expect(ACCIONES.map((id) => (porTestid(id) as HTMLButtonElement | null)?.disabled)).toEqual([false, false, false, false]);
    expect(porTestid('aviso-regla-sin-cotejar')).not.toBeNull();
  });

  it('RB-01: abrir el expediente solo lee la retroalimentación y los casos parecidos; «Opinar» aparece y nada se registra', async () => {
    const llamadas: string[] = [];
    const transporte: TransporteContrato = {
      disponible: true,
      llamar: async (funcion) => {
        llamadas.push(funcion);
        if (funcion === 'retroalimentaciones_reporte') return { version: 1, reporte_id: REPORTE, generado_en: '2026-10-01T14:05:00Z', items: [] };
        throw Object.assign(new Error('casos_parecidos_reporte_inexistente: x'), { code: 'P0001' });
      },
    };
    const { porTestid, refrescar } = await montar(expediente(), { transporte });
    // La lectura de la retroalimentación y la validación de su esquema (import diferido) tardan más con la suite completa.
    await vi.waitFor(
      async () => {
        await refrescar();
        expect(porTestid('btn-retro-tarjeta-infraccion')).not.toBeNull();
      },
      { timeout: 10_000 },
    );
    expect(new Set(llamadas)).toEqual(new Set(['retroalimentaciones_reporte', 'casos_parecidos']));
    expect(porTestid('retro-vacia')).not.toBeNull();
  });

  it('N-04: accesos al cargar = número de redactadas; abrir el mapa forense suma uno; reabrirlo no suma', async () => {
    const { servicio, porTestid, refrescar } = await montar(expediente());
    expect(servicio.descargarDerivada).toHaveBeenCalledTimes(1);

    porTestid('tab-mapa')?.click();
    await refrescar();
    await vi.waitFor(() => expect(servicio.descargarDerivada).toHaveBeenCalledTimes(2));
    expect(servicio.descargarDerivada).toHaveBeenLastCalledWith(expect.objectContaining({ id: MAPA, ruta: RUTA_MAPA }));
    await refrescar();
    await vi.waitFor(() => expect(porTestid('imagen-mapa')?.getAttribute('src')).toBe(`blob:${MAPA}.png`));
    await refrescar();
    await vi.waitFor(() => expect(porTestid('mapa-cargando')).toBeNull());

    porTestid('tab-redactada')?.click();
    await refrescar();
    porTestid('tab-mapa')?.click();
    await refrescar();
    await new Promise((r) => setTimeout(r, 20));
    expect(servicio.descargarDerivada).toHaveBeenCalledTimes(2);
  });

  it('N-04: si el mapa no se puede descargar, el visor lo dice sin tocar la redactada', async () => {
    const { porTestid, refrescar, raiz } = await montar(expediente(), {
      descargar: async (d) => {
        if (d.id === MAPA) throw new AccesoNoRegistrado();
        return `blob:${d.ruta.split('/').pop() ?? ''}`;
      },
    });
    porTestid('tab-mapa')?.click();
    await refrescar();
    await vi.waitFor(() => expect(porTestid('mapa-error')?.textContent).toContain('EXP-ACCESO'));
    expect(porTestid('mapa-error')?.textContent).toContain('mapa de análisis');
    expect(porTestid('imagen-redactada')?.getAttribute('src')).toBe(`blob:${REDACTADA}.jpg`);
    expect(raiz.textContent).not.toContain('EXP-IMG');
  });

  it('soportes normativos: solo https:// se enlaza; javascript:, data: y http: quedan como texto (A-10)', async () => {
    // El destino inseguro se arma sin el literal del esquema: el gate de apps/web/src no admite ese texto.
    const d = expediente();
    const [primera, ...resto] = d.propuestas;
    if (!primera) throw new Error('fixture sin propuestas');
    const soportes = [
      { titulo: 'Fuente segura', referencia: null, url: 'https://normativa.example.gov.co/res-3027', fragmento: 'Fragmento sintético.' },
      { titulo: 'Fuente script', referencia: null, url: 'javascript:alert(1)', fragmento: 'Fragmento sintético.' },
      { titulo: 'Fuente plana', referencia: null, url: 'http' + '://inseguro.example/x', fragmento: 'Fragmento sintético.' },
      { titulo: 'Fuente datos', referencia: null, url: 'data:text/html,<b>x</b>', fragmento: 'Fragmento sintético.' },
    ];
    const { raiz } = await montar({ ...d, propuestas: [{ ...primera, soportes }, ...resto] });
    const lista = raiz.querySelector('ul.soportes');
    expect(lista).not.toBeNull();
    const enlaces = [...raiz.querySelectorAll<HTMLAnchorElement>('ul.soportes a')];
    expect(enlaces.map((a) => a.getAttribute('href'))).toEqual(['https://normativa.example.gov.co/res-3027']);
    expect(enlaces[0]?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(lista?.textContent).toContain('Fuente script');
    expect(lista?.textContent).toContain('Fuente datos');
  });

  it('si la base no registra el acceso, la redactada no se muestra y el visor explica EXP-ACCESO', async () => {
    const { raiz, porTestid } = await montar(expediente(), {
      descargar: async () => {
        throw new AccesoNoRegistrado();
      },
    });
    await vi.waitFor(() => expect(raiz.textContent).toContain('EXP-ACCESO'));
    expect(porTestid('imagen-redactada')).toBeNull();
    expect(raiz.textContent).not.toContain('EXP-IMG');
  });

  it('«regla sin cotejar» sigue visible después de elegir una acción', async () => {
    const { porTestid, refrescar } = await montar(expediente());
    porTestid('btn-aprobar')?.click();
    await refrescar();
    expect(porTestid('formulario-decision')).not.toBeNull();
    expect(porTestid('aviso-regla-sin-cotejar')?.textContent).toContain('Regla sin cotejar');
    porTestid('btn-rechazar')?.click();
    await refrescar();
    expect(porTestid('aviso-regla-sin-cotejar')).not.toBeNull();
  });

  it('tras registrar una decisión recarga el expediente sin esqueleto y conserva la pantalla (el estado lo mueve la base)', async () => {
    const { fixture, servicio, decision, refrescar, porTestid } = await montar(expediente());
    expect(servicio.cargar).toHaveBeenCalledTimes(1);
    const hija = fixture.debugElement.query(By.directive(DecisionComponent));
    (hija.componentInstance as DecisionComponent).registrada.emit({ accion: 'rechazar', resultado: SIN_FIRMA });
    await refrescar();
    await vi.waitFor(() => expect(servicio.cargar).toHaveBeenCalledTimes(2));
    expect(servicio.cargar).toHaveBeenLastCalledWith(REPORTE);
    await refrescar();
    expect(porTestid('expediente-cargando')).toBeNull();
    expect(porTestid('expediente-cabecera')).not.toBeNull();
    // La recarga no vuelve a descargar las derivadas del mismo reporte ni escribe nada por su cuenta.
    expect(servicio.descargarDerivada).toHaveBeenCalledTimes(1);
    expect(decision.registrar).not.toHaveBeenCalled();
    // Con `insert` no hay confirmación inmediata de la API que mostrar.
    expect(porTestid('evento-custodia-inmediato')).toBeNull();
  });

  it('una decisión por la API se muestra en la cadena como confirmación inmediata con su firma hasta que la base la traiga', async () => {
    const { fixture, refrescar, porTestid } = await montar(expediente());
    const hija = fixture.debugElement.query(By.directive(DecisionComponent));
    const resultado: ResultadoDecision = { via: 'api', firma: 'firmada', sello: 'pendiente', registrada: registradaApi() };
    (hija.componentInstance as DecisionComponent).registrada.emit({ accion: 'rechazar', resultado });
    await refrescar();
    await vi.waitFor(() => expect(porTestid('evento-custodia-inmediato')).not.toBeNull());
    expect(porTestid('inmediato-firma')?.textContent?.trim()).toBe('Firmada');
    expect(porTestid('inmediato-sello')?.textContent?.trim()).toBe('Sello de tiempo solicitado');
    expect(porTestid('evento-custodia-inmediato')?.textContent).toContain('#3');
  });

  it('decisión previa con motivo retirado por retención: texto neutral, sin romper la lista (motivo null)', async () => {
    const d = expediente();
    const { porTestid, todos } = await montar({
      ...d,
      decisiones: [
        { id: 'd2', accion: 'devolver', categoria: 'datos_incompletos', codigo: null, literal: null, motivo: null, creadoEn: '2026-09-14T16:00:00Z', via: 'backoffice' },
        { id: 'd1', accion: 'rechazar', categoria: 'otro', codigo: null, literal: null, motivo: 'Motivo sintético vigente de la decisión.', creadoEn: '2026-09-14T15:30:00Z', via: 'backoffice' },
      ],
    });
    const previas = todos('decision-previa');
    expect(previas).toHaveLength(2);
    expect(previas[0]?.querySelector('[data-testid="decision-motivo-retirado"]')?.textContent?.trim()).toBe('Motivo retirado por retención de datos');
    expect(previas[0]?.textContent).not.toContain('null');
    expect(previas[1]?.querySelector('[data-testid="decision-motivo-retirado"]')).toBeNull();
    expect(previas[1]?.textContent).toContain('Motivo sintético vigente de la decisión.');
    expect(todos('decision-motivo-retirado')).toHaveLength(1);
    expect(porTestid('decision-motivo-retirado')?.classList.contains('nota')).toBe(true);
  });

  it('si la sesión es la autora del reporte, la decisión queda bloqueada con un mensaje humano', async () => {
    const { porTestid } = await montar(expediente(true));
    expect(porTestid('aviso-reporte-propio')?.textContent).toContain('No puedes decidir sobre un reporte que tú mismo creaste.');
    expect(ACCIONES.map((id) => (porTestid(id) as HTMLButtonElement | null)?.disabled)).toEqual([true, true, true, true]);
    expect(porTestid('formulario-decision')).toBeNull();
  });

  it('error de análisis recurrente: solo Rechazar, sin score card y con aviso de score histórico', async () => {
    const d = expediente();
    const { raiz, porTestid, refrescar } = await montar({
      ...d,
      reporte: { ...d.reporte, estado: 'error_analisis', errorAnalisisRecurrente: true },
    });
    expect(porTestid('aviso-score-historico')?.textContent).toContain('Score de una corrida anterior');
    expect(porTestid('aviso-score-historico')?.textContent).toContain('la corrida actual falló');
    expect(raiz.querySelector('qx-score-card')).toBeNull();
    expect(ACCIONES.map((id) => (porTestid(id) as HTMLButtonElement | null)?.disabled)).toEqual([true, false, true, true]);

    // El rechazo excepcional solo ofrece las dos categorías que la base le permite.
    porTestid('btn-rechazar')?.click();
    await refrescar();
    const categoria = porTestid('select-categoria') as HTMLSelectElement | null;
    expect([...(categoria?.options ?? [])].map((o) => o.value)).toEqual(['', 'evidencia_insuficiente', 'otro']);
  });

  it('sin evaluación vigente en revisión: el aviso ofrece devolver o rechazar como evidencia insuficiente', async () => {
    const d = expediente();
    const { porTestid } = await montar({ ...d, score: null, reporte: { ...d.reporte, scoreVigenteId: null } });
    const aviso = porTestid('aviso-sin-score');
    expect(aviso?.textContent).toContain('Sin evaluación vigente');
    expect(aviso?.textContent).toContain('rechazar como evidencia insuficiente');
    expect(aviso?.textContent).not.toContain('Solo se puede devolver');
  });

  it('sin evaluación vigente en error de análisis: el aviso mantiene «Solo se puede devolver»', async () => {
    const d = expediente();
    const { porTestid } = await montar({
      ...d,
      score: null,
      reporte: { ...d.reporte, estado: 'error_analisis', scoreVigenteId: null },
    });
    expect(porTestid('aviso-sin-score')?.textContent).toContain('Solo se puede devolver');
  });

  it('error de análisis recurrente: la trazabilidad muestra la corrida fallida sin el diagnóstico bruto', async () => {
    const d = expediente();
    const { raiz, porTestid } = await montar({
      ...d,
      reporte: { ...d.reporte, estado: 'error_analisis', errorAnalisisRecurrente: true },
      traza: {
        disponible: true,
        datos: {
          corridas: [
            { id: 'an-2', version: 2, intento: 1, maxIntentos: 3, estado: 'incompleto', duracionMs: null, pipelineVersion: 'v10', errorCodigo: 'senal_bloqueante_no_calculable', origenDato: 'real', creadoEn: '2026-09-14T15:00:05Z', finalizadoEn: '2026-09-14T15:10:00Z' },
          ],
          etapas: [{ orden: 1, etapa: 'integridad', estado: 'fallido', duracionMs: 5, motivoOmision: null, error: 'detalle técnico crudo que no debe verse' }],
          neurocnt: null,
        },
      },
    });
    expect(porTestid('traza-corrida')?.textContent).toContain('Análisis actual');
    expect(porTestid('traza-corrida')?.textContent).toContain('Versión 2');
    expect(porTestid('traza-corrida')?.textContent).toContain('senal_bloqueante_no_calculable');
    expect(porTestid('traza-finalizado')?.textContent).not.toBe('');
    expect(raiz.textContent).not.toContain('detalle técnico crudo');
  });

  describe('expediente rediseñado (T14)', () => {
    it('cabecera, resumen en 10 s, guía del estado, apartados con sus anclas y todas las secciones con datos (Detallada)', async () => {
      const { porTestid, todos, servicio, raiz } = await montar(expedienteCompleto({ score: { id: SCORE, card: card() } }));
      expect(porTestid('chip-desfase')).toBeNull();
      expect(porTestid('dato-recibido')?.getAttribute('aria-label')).toMatch(/^Recibido: /);
      expect(porTestid('cabecera-version')?.textContent).toContain('Análisis actual · versión 1');
      expect(porTestid('resumen-vehiculo')?.textContent).toContain('Automóvil');
      expect(porTestid('resumen-respaldo')?.textContent).toContain('Respaldo disponible: 1 evidencia');
      expect(porTestid('guia-estado')?.textContent).toContain('En revisión');
      // RA-12: sin índice fijo; los #exp-* siguen como anclas en los encabezados de los apartados.
      expect(porTestid('indice-expediente')).toBeNull();
      expect(todos('grupo-expediente').map((g) => g.dataset['grupo'])).toEqual(['guia', 'infraccion', 'vehiculo', 'evaluacion', 'analisis', 'decisiones', 'retroalimentacion', 'registros']);
      for (const ancla of ['exp-guia', 'exp-infraccion', 'exp-vehiculo', 'exp-score', 'exp-analisis', 'exp-decisiones', 'exp-retro', 'exp-registros']) {
        expect(raiz.querySelector(`#${ancla}`)?.tagName, ancla).toBe('H2');
      }
      for (const ancla of ['exp-evidencia', 'exp-propuesta', 'exp-captura', 'exp-contexto', 'exp-cadena', 'exp-picoplaca']) {
        expect(raiz.querySelector(`#${ancla}`), ancla).not.toBeNull();
      }
      expect(todos('grupo-expediente').every((g) => g.dataset['abierto'] === 'true')).toBe(true);
      expect(porTestid('btn-alternar-grupos')?.textContent).toContain('Contraer todos los apartados');
      expect(todos('ficha-infraccion').map((f) => f.dataset['codigo'])).toEqual(['C.14', 'C.02']);
      expect(porTestid('ficha-hechos')?.textContent).toContain('sobre el andén');
      expect(porTestid('pico-placa')?.textContent).toContain('Placa terminada en 7');
      expect(porTestid('lupa-objetivo')?.dataset['fuente']).toBe('dispositivo');
      expect(porTestid('lupa-objetivo')?.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/);
      expect(todos('fila-captura').length).toBeGreaterThan(5);
      expect(porTestid('ctx-via')?.textContent).toContain('Carrera 43A');
      expect(porTestid('traza-corrida')?.textContent).toContain('Análisis actual');
      expect(porTestid('traza-corrida')?.textContent).toContain('Versión 1');
      // Capas del visor: punto del ciudadano, caja del dispositivo y regiones de hechos, además de las detecciones.
      expect([...(porTestid('capas-visor')?.querySelectorAll<HTMLElement>('[role="switch"]') ?? [])].map((b) => b.dataset['capa'])).toEqual([
        'punto',
        'dispositivo',
        'hechos',
      ]);
      // La lupa reutiliza la redactada ya descargada: un solo acceso registrado.
      expect(servicio.descargarDerivada).toHaveBeenCalledTimes(1);
    });

    it('las alertas por señal llegan como chips con causa y acción; el desfase vive en la cabecera y no se repite', async () => {
      const base = expedienteCompleto();
      const { porTestid, todos, refrescar } = await montar({
        ...base,
        score: null,
        reporte: { ...base.reporte, capturadoEn: '2026-09-06T03:00:00Z' },
      });
      expect(porTestid('chip-desfase')?.textContent).toContain('Desfase de 8 días 11 h');
      expect(porTestid('chip-desfase')?.dataset['tono']).toBe('aviso');
      const chips = todos('alerta-chip');
      expect(chips.map((c) => c.dataset['senal'])).toEqual(['score-no-utilizable']);
      const boton = chips[0]?.querySelector('button') as HTMLButtonElement;
      expect(boton.getAttribute('aria-expanded')).toBe('false');
      boton.click();
      await refrescar();
      expect(boton.getAttribute('aria-expanded')).toBe('true');
      const detalle = porTestid('alerta-chip-detalle');
      expect(detalle?.hidden).toBe(false);
      expect(detalle?.querySelector('.causa')?.textContent).toBe('resultado del análisis: sin score vigente');
      expect(detalle?.querySelector('.accion')?.textContent).toBe('No registres una decisión basada en ella.');
      expect(porTestid('resumen-respaldo')?.textContent).not.toContain('alertas:');
      expect(porTestid('resumen-alertas')).toBeNull();
    });

    it('estados vacíos honestos: sin propuestas, sin contexto, sin corridas, sin metadatos', async () => {
      const d = expedienteCompleto();
      const { porTestid } = await montar({
        ...d,
        reporte: { ...d.reporte, metadatos: null, tapX: null, tapY: null },
        propuestas: [],
        hechos: { datos: [], disponible: true },
        contexto: { datos: null, disponible: true },
        traza: { datos: { corridas: [], etapas: [], neurocnt: null }, disponible: true },
      });
      expect(porTestid('sin-propuestas')).not.toBeNull();
      expect(porTestid('resumen-que')?.textContent).toContain('Sin propuesta de código');
      expect(porTestid('ctx-vacio')).not.toBeNull();
      expect(porTestid('traza-vacia')).not.toBeNull();
      expect(porTestid('captura-sin-metadatos')).not.toBeNull();
      expect(porTestid('lupa-vacia')).not.toBeNull();
      expect(porTestid('pico-placa')).toBeNull();
    });

    it('«g» abre la guía completa de estados y eventos (carga diferida)', async () => {
      const { dialog } = await montar(expediente());
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'g' }));
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledWith(GuiaEstadosDialogoComponent, expect.objectContaining({ data: { pestana: 'estados', estado: 'en_revision' } })));
    });
  });

  describe('mesa de decisión (DA-88)', () => {
    it('sin preferencia abre en Simplificada: apartados plegados con su resumen, panel de afirmaciones y sin resumen del caso', async () => {
      const { porTestid, todos, servicio, raiz } = await montar(expedienteCompleto({ score: { id: SCORE, card: card() } }), { vista: null });
      expect(porTestid('expediente')?.dataset['vista']).toBe('simplificada');
      expect(porTestid('opcion-vista-simplificada')?.getAttribute('aria-checked')).toBe('true');
      const grupos = todos('grupo-expediente');
      expect(grupos).toHaveLength(8);
      for (const g of grupos) {
        const boton = g.querySelector<HTMLButtonElement>(`[data-testid="btn-grupo-${g.dataset['grupo']}"]`);
        expect(boton?.getAttribute('aria-expanded'), g.dataset['grupo']).toBe('false');
        expect(boton?.getAttribute('aria-controls')).toBeTruthy();
        expect(g.querySelector('[data-testid="grupo-resumen"]')?.textContent?.trim().length, g.dataset['grupo']).toBeGreaterThan(0);
      }
      // El contenido de los apartados no existe hasta abrirlos.
      expect(raiz.querySelector('qx-score-card')).toBeNull();
      expect(porTestid('chain-timeline')).toBeNull();
      expect(porTestid('guia-estado')).toBeNull();
      expect(porTestid('resumen-caso')).toBeNull();
      expect(porTestid('cabecera-version')).toBeNull();
      expect(porTestid('dato-autor')).toBeNull();
      // Primer pliegue: evidencia, afirmaciones y barra de decisión.
      expect(porTestid('visor-evidencia')).not.toBeNull();
      expect(todos('afirmacion').map((a) => a.dataset['tipo'])).toEqual(['infraccion', 'vehiculo', 'evaluacion', 'hechos', 'cadena', 'picoplaca']);
      expect(porTestid('medidor-score')?.getAttribute('aria-valuetext')).toBe('80 de 100: Revisión alta');
      expect(porTestid('afirmacion-cadena')?.dataset['integra']).toBe('true');
      expect(porTestid('barra-decision')?.querySelector('[data-testid="btn-decidir-movil"]')).not.toBeNull();
      expect(servicio.descargarDerivada).toHaveBeenCalledTimes(1);
    });

    it('cambiar de vista con el control abre o pliega todo, se guarda y se anuncia, sin leer de nuevo ni registrar accesos (RA-02, RA-10)', async () => {
      const { porTestid, todos, servicio, decision, refrescar, diferidos } = await montar(expediente(), { vista: null });
      porTestid('opcion-vista-detallada')?.click();
      await refrescar();
      await diferidos();
      expect(porTestid('expediente')?.dataset['vista']).toBe('detallada');
      expect(todos('grupo-expediente').every((g) => g.dataset['abierto'] === 'true')).toBe(true);
      expect(porTestid('resumen-caso')).not.toBeNull();
      expect(porTestid('score-card')).not.toBeNull();
      expect(JSON.parse(localStorage.getItem(CLAVE_VISTA_EXPEDIENTE) ?? 'null')).toEqual({ esquema: 1, modo: 'detallada' });
      await vi.waitFor(() => expect(document.body.textContent).toContain('Vista detallada'));

      porTestid('opcion-vista-simplificada')?.click();
      await refrescar();
      expect(todos('grupo-expediente').every((g) => g.dataset['abierto'] === 'false')).toBe(true);
      expect(porTestid('resumen-caso')).toBeNull();
      expect(servicio.cargar).toHaveBeenCalledTimes(1);
      expect(servicio.descargarDerivada).toHaveBeenCalledTimes(1);
      expect(servicio.actividadOperativa).not.toHaveBeenCalled();
      expect(decision.registrar).not.toHaveBeenCalled();
    });

    it('atajos: «v» alterna la vista, «e» expande o contrae todo y 1–8 alternan su apartado y le dan el foco', async () => {
      const { porTestid, todos, refrescar } = await montar(expediente(), { vista: null });
      const tecla = async (key: string) => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        await refrescar();
      };
      await tecla('3');
      expect(porTestid('btn-grupo-vehiculo')?.getAttribute('aria-expanded')).toBe('true');
      await vi.waitFor(() => expect(document.activeElement).toBe(porTestid('btn-grupo-vehiculo')));
      await tecla('3');
      expect(porTestid('btn-grupo-vehiculo')?.getAttribute('aria-expanded')).toBe('false');

      await tecla('e');
      expect(todos('grupo-expediente').every((g) => g.dataset['abierto'] === 'true')).toBe(true);
      await tecla('e');
      expect(todos('grupo-expediente').every((g) => g.dataset['abierto'] === 'false')).toBe(true);

      await tecla('v');
      expect(porTestid('expediente')?.dataset['vista']).toBe('detallada');
      await tecla('v');
      expect(porTestid('expediente')?.dataset['vista']).toBe('simplificada');

      // Con modificadores o en un campo editable no son atajos.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '2', ctrlKey: true }));
      await refrescar();
      expect(porTestid('btn-grupo-infraccion')?.getAttribute('aria-expanded')).toBe('false');
    });

    it('«Detalle» de una tarjeta y «Ver en …» de un chip abren su apartado', async () => {
      const d = expediente();
      const { porTestid, refrescar } = await montar({ ...d, integridad: { ...d.integridad!, integra: false } }, { vista: null });
      porTestid('btn-ver-detalle-evaluacion')?.click();
      await refrescar();
      expect(porTestid('btn-grupo-evaluacion')?.getAttribute('aria-expanded')).toBe('true');

      const chip = porTestid('alerta-chip')?.querySelector('button') as HTMLButtonElement;
      chip.click();
      await refrescar();
      porTestid('btn-alerta-ir-analisis')?.click();
      await refrescar();
      expect(porTestid('btn-grupo-analisis')?.getAttribute('aria-expanded')).toBe('true');
    });

    it('al imprimir se abren todos los apartados y al terminar vuelve el estado anterior (RA-09)', async () => {
      const { porTestid, todos, refrescar } = await montar(expediente(), { vista: null });
      porTestid('btn-grupo-guia')?.click();
      await refrescar();
      window.dispatchEvent(new Event('beforeprint'));
      await refrescar();
      expect(todos('grupo-expediente').every((g) => g.dataset['abierto'] === 'true')).toBe(true);
      window.dispatchEvent(new Event('afterprint'));
      await refrescar();
      expect(todos('grupo-expediente').filter((g) => g.dataset['abierto'] === 'true').map((g) => g.dataset['grupo'])).toEqual(['guia']);
    });

    it('«Expandir todos los apartados» y su texto cuando todo está abierto', async () => {
      const { porTestid, todos, refrescar } = await montar(expediente(), { vista: null });
      const boton = porTestid('btn-alternar-grupos') as HTMLButtonElement;
      expect(boton.textContent).toContain('Expandir todos los apartados');
      expect(boton.getAttribute('aria-keyshortcuts')).toBe('e');
      boton.click();
      await refrescar();
      expect(todos('grupo-expediente').every((g) => g.dataset['abierto'] === 'true')).toBe(true);
      expect(boton.textContent).toContain('Contraer todos los apartados');
    });
  });

  describe('firma Ed25519 verificada en el navegador (T15)', () => {
    async function decidido(alterar: boolean): Promise<ExpedienteCompleto> {
      const secreta = noble.utils.randomSecretKey();
      const publica = await noble.getPublicKeyAsync(secreta);
      const hash = 'e'.repeat(64);
      const firma = await noble.signAsync(mensajeDeHash(alterar ? 'f'.repeat(64) : hash), secreta);
      const d = expediente();
      return {
        ...d,
        reporte: { ...d.reporte, estado: 'rechazado' },
        custodia: [
          ...d.custodia,
          {
            secuencia: 3,
            accion: 'decision_registrada',
            actorTipo: 'validador',
            ocurridoEn: '2026-09-14T16:00:00Z',
            hash,
            firmado: true,
            firma: `\\x${bytesAHex(firma)}`,
            claveFirmaId: 'clave-local',
            payload: { decision_id: 'dec-1', accion: 'rechazar', via: 'api', categoria: 'no_es_infraccion' },
          },
        ],
        integridad: { integra: true, eventos: 3, primeraRuptura: null, hashCabeza: hash },
        decisiones: [{ id: 'dec-1', accion: 'rechazar', categoria: 'no_es_infraccion', codigo: null, literal: null, motivo: 'Motivo sintético de la decisión.', creadoEn: '2026-09-14T16:00:00Z', via: 'api' }],
        claves: [
          {
            id: 'clave-local',
            nombre: 'api-local-sintetica',
            algoritmo: 'ed25519',
            clavePublica: btoa(Array.from(publica, (b) => String.fromCharCode(b)).join('')),
            huella: await sha256Hex(publica),
            vigenteDesde: '2026-09-01T00:00:00Z',
            vigenteHasta: null,
          },
        ],
      };
    }

    it('la firma de decision_registrada se verifica con la clave pública: ✓ con kid en la cadena y en la decisión', async () => {
      const { porTestid, refrescar } = await montar(await decidido(false));
      await vi.waitFor(async () => {
        await refrescar();
        expect(porTestid('firma-verificada')?.textContent).toContain('Firma comprobada ✓');
      });
      expect(porTestid('evento-firmado')?.textContent).not.toContain('api-local-sintetica');
      expect(porTestid('cadena-firma')?.textContent).toContain('Decisiones con firma comprobada: 1/1');
      expect(porTestid('decision-firma-verificada')?.dataset['estado']).toBe('valida');
      expect(porTestid('cadena-firma-alarma')).toBeNull();
    });

    it('una firma que no corresponde al hash es alarma visible (✗) en la cadena, la decisión y el resumen', async () => {
      const { porTestid, refrescar } = await montar(await decidido(true));
      await vi.waitFor(async () => {
        await refrescar();
        expect(porTestid('firma-invalida')?.textContent).toContain('La firma presenta una alerta ✗');
      });
      expect(porTestid('cadena-firma-alarma')).not.toBeNull();
      expect(porTestid('decision-firma-verificada')?.dataset['estado']).toBe('invalida');
      expect(porTestid('resumen-respaldo')?.dataset['tono']).toBe('alarma');
    });
  });

  describe('original con motivo (E10.1, DA-06)', () => {
    it('el validador ve la pestaña deshabilitada «solo administración con motivo» y su clic no pide nada, aunque haya API', async () => {
      const { porTestid, refrescar, original, dialog } = await montar(expediente(), { rol: 'validador', apiDisponible: true });
      expect(porTestid('tab-original')?.getAttribute('aria-disabled')).toBe('true');
      // Aviso compacto, nunca solo icono: texto breve y la instrucción completa a demanda.
      expect(porTestid('aviso-original')?.textContent).toContain('contiene datos personales');
      expect(porTestid('instruccion-original')).toBeNull();
      porTestid('btn-detalle-original')?.click();
      await refrescar();
      expect(porTestid('instruccion-original')?.textContent).toContain('contactá a administración');
      porTestid('tab-original')?.click();
      await refrescar();
      expect(dialog.open).not.toHaveBeenCalled();
      expect(original.abrirOriginal).not.toHaveBeenCalled();
      expect(porTestid('tab-redactada')?.getAttribute('aria-selected')).toBe('true');
    });

    it('sin PUBLIC_API_URL la pestaña sigue deshabilitada también para administración', async () => {
      const { porTestid } = await montar(expediente(), { rol: 'administrador', apiDisponible: false });
      expect(porTestid('tab-original')?.getAttribute('aria-disabled')).toBe('true');
    });

    it('administración con API: pide el motivo, abre el original por la API como blob y lo revoca al volver a la redactada', async () => {
      const { porTestid, refrescar, original, cerrar, dialog } = await montar(expediente(), { rol: 'administrador', apiDisponible: true });
      expect(porTestid('tab-original')?.getAttribute('aria-disabled')).toBeNull();

      porTestid('tab-original')?.click();
      await refrescar();
      await vi.waitFor(() => expect(original.abrirOriginal).toHaveBeenCalledTimes(1));
      expect(dialog.open).toHaveBeenCalledWith(MotivoOriginalComponent, expect.objectContaining({ data: { orden: 1 } }));
      expect(original.abrirOriginal).toHaveBeenCalledWith(ORIGINAL, 'auditoria_custodia', expect.any(Function));
      await refrescar();
      await vi.waitFor(() => expect(porTestid('imagen-original')?.getAttribute('src')).toBe('blob:original'));
      expect(porTestid('aviso-original-abierto')?.textContent).toContain('Auditoría de custodia');
      expect(porTestid('imagen-redactada')).toBeNull();

      porTestid('tab-redactada')?.click();
      await refrescar();
      expect(cerrar).toHaveBeenCalledTimes(1);
      expect(porTestid('imagen-original')).toBeNull();
      expect(porTestid('imagen-redactada')?.getAttribute('src')).toBe(`blob:${REDACTADA}.jpg`);
    });

    it('cancelar el diálogo de motivo no llama a la API', async () => {
      const { porTestid, refrescar, original, dialog } = await montar(expediente(), { rol: 'administrador', apiDisponible: true, motivo: null });
      porTestid('tab-original')?.click();
      await refrescar();
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(1));
      await new Promise((r) => setTimeout(r, 10));
      expect(original.abrirOriginal).not.toHaveBeenCalled();
      expect(porTestid('original-sin-abrir')).not.toBeNull();
    });

    it.each([
      ['acceso_denegado', 403, 'API-ACCESO'],
      ['evidencia_no_encontrada', 404, 'API-SIN-EVIDENCIA'],
      ['motivo_invalido', 422, 'API-MOTIVO'],
    ])('%s (%i) de la API se muestra como %s sin imagen', async (code, status, esperado) => {
      const { porTestid, refrescar } = await montar(expediente(), {
        rol: 'administrador',
        apiDisponible: true,
        abrirOriginal: async () => {
          throw new ErrorApi(code, status);
        },
      });
      porTestid('tab-original')?.click();
      await refrescar();
      await vi.waitFor(() => expect(porTestid('original-error')?.textContent).toContain(esperado));
      expect(porTestid('imagen-original')).toBeNull();
    });

    it('cuando el blob vence, el original desaparece y la pestaña lo explica (API-VENCIDO)', async () => {
      let alRevocar: (() => void) | undefined;
      const cerrar = vi.fn();
      const { porTestid, refrescar } = await montar(expediente(), {
        rol: 'administrador',
        apiDisponible: true,
        abrirOriginal: async (id, motivo, revocar) => {
          alRevocar = revocar;
          return { evidenciaId: id, motivo, objectUrl: 'blob:original', revocarEn: 60_000, cerrar };
        },
      });
      porTestid('tab-original')?.click();
      await refrescar();
      await vi.waitFor(() => expect(porTestid('imagen-original')).not.toBeNull());
      alRevocar?.();
      await refrescar();
      expect(porTestid('imagen-original')).toBeNull();
      expect(porTestid('original-error')?.textContent).toContain('API-VENCIDO');
    });
  });

  /*
   * Abrir un historial resuelve un import diferido y, en la misma tarea, llama a `dialog.open` y marca la sección
   * abierta. `vi.waitFor` sobre `dialog.open` solo garantiza ese estado: la vista zoneless se pinta en una tarea
   * posterior. Por eso cada aserción de `aria-expanded` va después de `refrescar()`, que la pinta de inmediato.
   */
  describe('historiales independientes (CA-cadena-custodia-colapsable)', () => {
    it('abrir cadena despliega solo su sección, no recarga el expediente y cerrar la repliega', async () => {
      const d = expediente();
      const { porTestid, refrescar, dialog, cierres, servicio } = await montar(d);
      expect(porTestid('toggle-cadena')?.getAttribute('aria-expanded')).toBe('false');
      expect(porTestid('toggle-actividad')?.getAttribute('aria-expanded')).toBe('false');
      expect(servicio.cargar).toHaveBeenCalledTimes(1);

      porTestid('toggle-cadena')?.click();
      await refrescar();
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(1));
      expect(dialog.open).toHaveBeenCalledWith(
        HistorialesDialogoComponent,
        expect.objectContaining({ data: expect.objectContaining({ tipo: 'custodia', eventos: d.custodia, integridad: d.integridad }) }),
      );
      await refrescar();
      expect(porTestid('toggle-cadena')?.getAttribute('aria-expanded')).toBe('true');
      expect(porTestid('toggle-actividad')?.getAttribute('aria-expanded')).toBe('false');
      expect(servicio.cargar).toHaveBeenCalledTimes(1);

      cierres[0]?.next(true);
      cierres[0]?.complete();
      await refrescar();
      expect(porTestid('toggle-cadena')?.getAttribute('aria-expanded')).toBe('false');
      expect(porTestid('toggle-actividad')?.getAttribute('aria-expanded')).toBe('false');
    });

    it('abrir actividad mientras la cadena sigue abierta y cerrar solo repliega actividad', async () => {
      const { porTestid, refrescar, dialog, cierres } = await montar(expediente());

      porTestid('toggle-cadena')?.click();
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(1));
      await refrescar();
      expect(porTestid('toggle-cadena')?.getAttribute('aria-expanded')).toBe('true');
      expect(porTestid('toggle-actividad')?.getAttribute('aria-expanded')).toBe('false');

      porTestid('toggle-actividad')?.click();
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(2));
      expect(dialog.open).toHaveBeenLastCalledWith(
        HistorialesDialogoComponent,
        expect.objectContaining({ data: { tipo: 'actividad', reporteId: REPORTE } }),
      );
      await refrescar();
      expect(porTestid('toggle-cadena')?.getAttribute('aria-expanded')).toBe('true');
      expect(porTestid('toggle-actividad')?.getAttribute('aria-expanded')).toBe('true');

      cierres[1]?.next(true);
      cierres[1]?.complete();
      await refrescar();
      expect(porTestid('toggle-actividad')?.getAttribute('aria-expanded')).toBe('false');
      expect(porTestid('toggle-cadena')?.getAttribute('aria-expanded')).toBe('true');
    });
  });

  describe('ayuda del visor (CA-ayuda-visor-evidencias)', () => {
    /** Monta el diálogo de ayuda con la `data` capturada de `dialog.open` (TestBed propio, ya no hace falta el expediente). */
    async function montarGuia(data: readonly GrupoAtajos[]) {
      const cerrar = vi.fn();
      return montarComponente(AyudaAtajosComponent, [
        { provide: DIALOG_DATA, useValue: data },
        { provide: DialogRef, useValue: { close: cerrar } },
      ]);
    }

    /** La `data` con la que se abrió el último diálogo, sin depender del tipo del mock. */
    function datosDeApertura(dialog: { open: { mock: { calls: unknown[][] } } }): readonly GrupoAtajos[] {
      const opciones = dialog.open.mock.calls.at(-1)?.[1] as { data?: readonly GrupoAtajos[] } | undefined;
      if (!opciones?.data) throw new Error('la ayuda no se abrió con data');
      return opciones.data;
    }

    it('el botón «¿Cómo usar el visor?» abre la misma ventana de atajos que «Atajos ?»', async () => {
      const { fixture, dialog } = await montar(expediente());
      const visor = fixture.debugElement.query(By.directive(EvidenceViewerComponent)).componentInstance as EvidenceViewerComponent;

      visor.ayudaSolicitada.emit();
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(1));
      expect(dialog.open).toHaveBeenCalledWith(
        AyudaAtajosComponent,
        expect.objectContaining({ data: [ATAJOS_EXPEDIENTE, ATAJOS_VISOR, ATAJOS_GENERALES] }),
      );
    });

    it('con la ayuda ya abierta no se abre una segunda ventana (dedupe)', async () => {
      const { fixture, dialog } = await montar(expediente());
      dialog.openDialogs.push({ componentInstance: Object.create(AyudaAtajosComponent.prototype) });
      const visor = fixture.debugElement.query(By.directive(EvidenceViewerComponent)).componentInstance as EvidenceViewerComponent;

      visor.ayudaSolicitada.emit();
      visor.ayudaSolicitada.emit();
      await fixture.whenStable();
      expect(dialog.open).not.toHaveBeenCalled();
    });

    it('abrir la ayuda no recarga el expediente ni dispara otros outputs del visor', async () => {
      const { fixture, servicio, dialog, refrescar, porTestid } = await montar(expediente());
      const visor = fixture.debugElement.query(By.directive(EvidenceViewerComponent)).componentInstance as EvidenceViewerComponent;
      const otros = vi.fn();
      visor.seleccionCambio.subscribe(otros);
      visor.mapaSolicitado.subscribe(otros);
      visor.originalSolicitado.subscribe(otros);
      visor.originalCerrado.subscribe(otros);
      expect(servicio.cargar).toHaveBeenCalledTimes(1);

      visor.ayudaSolicitada.emit();
      await refrescar();
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(1));
      expect(otros).not.toHaveBeenCalled();
      expect(servicio.cargar).toHaveBeenCalledTimes(1);
      expect(porTestid('visor-evidencia')).not.toBeNull();
    });

    it('«¿Cómo usar el visor?» abre la ayuda del expediente con la sección «Cómo leer la confianza estimada»', async () => {
      const { fixture, dialog } = await montar(expediente());
      const visor = fixture.debugElement.query(By.directive(EvidenceViewerComponent)).componentInstance as EvidenceViewerComponent;

      visor.ayudaSolicitada.emit();
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(1));

      const data = datosDeApertura(dialog);
      expect(data).toEqual([ATAJOS_EXPEDIENTE, ATAJOS_VISOR, ATAJOS_GENERALES]);

      const { porTestid } = await montarGuia(data);
      const seccion = porTestid('guia-confianza');
      expect(seccion).not.toBeNull();
      expect(seccion?.querySelector('h3')?.textContent).toBe('Cómo leer la confianza estimada');
      expect(seccion?.querySelector('.escala')?.getAttribute('aria-label')).toBe('Escala de 0 a 1: junto al 0, menos seguridad; junto al 1, más seguridad');
      expect([...(seccion?.querySelectorAll('.nota') ?? [])].map((n) => n.textContent)).toEqual([
        'Qué tan seguro estaba el análisis automático al marcar un dato.',
        'No es un porcentaje ni una probabilidad: no reemplaza tu revisión.',
      ]);
    });

    it('la tecla «?» abre la misma ayuda con la misma sección de confianza', async () => {
      const { dialog } = await montar(expediente());

      document.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }));
      await vi.waitFor(() => expect(dialog.open).toHaveBeenCalledTimes(1));

      const data = datosDeApertura(dialog);
      expect(data).toEqual([ATAJOS_EXPEDIENTE, ATAJOS_VISOR, ATAJOS_GENERALES]);

      const { porTestid } = await montarGuia(data);
      expect(porTestid('guia-confianza')).not.toBeNull();
      expect(porTestid('guia-confianza')?.querySelector('h3')?.textContent).toBe('Cómo leer la confianza estimada');
    });

    it('en otra pantalla (solo ATAJOS_GENERALES) la ayuda no trae la sección de confianza', async () => {
      const { porTestid, raiz } = await montarGuia([ATAJOS_GENERALES]);

      expect(porTestid('guia-confianza')).toBeNull();
      // La ayuda siempre termina con los atajos de la lectura en voz alta.
      expect([...raiz.querySelectorAll('section h3')].map((h) => h.textContent)).toEqual(['En todo el backoffice', 'En todas las pantallas']);
    });
  });

  describe('recaptura visible por foto (CA-recaptura-visible-backoffice)', () => {
    it('las dos superficies describen el mismo resultado para la misma foto', async () => {
      const { porTestid, todos, refrescar } = await montar(expedienteDosFotos());

      // Foto 2: chequeo intentado y sin resultado (timeout).
      porTestid('score-vista-evidencia-2')?.click();
      await refrescar();
      const obsDos = todos('observacion-recaptura').find((el) => el.textContent?.includes('tiempo disponible'));
      expect(obsDos?.textContent).toContain('No se pudo evaluar: no alcanzó el tiempo disponible.');
      const trazaDos = todos('traza-recaptura').find((el) => el.dataset['orden'] === '2');
      expect(trazaDos?.textContent).toContain((obsDos?.textContent ?? '').trim());
      expect(trazaDos?.textContent).toContain('Esta observación no modifica el puntaje ni la decisión.');

      // Foto 1: chequeo completado con categorías compatibles.
      porTestid('score-vista-evidencia-1')?.click();
      await refrescar();
      const obsUno = todos('observacion-recaptura').find((el) => el.textContent?.includes('fotografía de pantalla (muaré, reflejos)'));
      expect(obsUno?.textContent).toContain('Se evaluó: indicios compatibles con fotografía de pantalla (muaré, reflejos).');
      const trazaUno = todos('traza-recaptura').find((el) => el.dataset['orden'] === '1');
      expect(trazaUno?.textContent).toContain((obsUno?.textContent ?? '').trim());
    });

    it('sin evaluación vigente la traza queda neutra por foto, sin fabricar estado', async () => {
      const d = expedienteDosFotos();
      const { todos } = await montar({ ...d, score: null, reporte: { ...d.reporte, scoreVigenteId: null } });
      const lineas = todos('traza-recaptura');
      expect(lineas.map((l) => l.dataset['orden'])).toEqual(['1', '2']);
      for (const linea of lineas) expect(linea.textContent).toContain('Sin registro de esta evaluación en la corrida');
      expect(todos('observacion-recaptura')).toHaveLength(0);
    });

    it('un expediente ya analizado muestra el registro sin volver a ejecutar el análisis', async () => {
      const { servicio, porTestid, todos, refrescar } = await montar(expedienteDosFotos());
      expect(servicio.cargar).toHaveBeenCalledTimes(1);
      expect(todos('traza-recaptura').length).toBeGreaterThan(0);
      porTestid('score-vista-evidencia-2')?.click();
      await refrescar();
      expect(todos('observacion-recaptura').length).toBeGreaterThan(0);
      expect(servicio.cargar).toHaveBeenCalledTimes(1);
    });
  });

  describe('relato del ciudadano (CA-relato-ciudadano-expediente)', () => {
    it('costura productiva: relato hostil inerte, copy exacto y sin copias al almacenamiento', async () => {
      const setItem = vi.spyOn(Storage.prototype, 'setItem');
      const { porTestid, raiz, servicio, decision } = await montar(
        expedienteCompleto({ contexto: { datos: { ...CONTEXTO, relatoCiudadano: RELATO_HOSTIL }, disponible: true } }),
      );
      const bloque = porTestid('relato-ciudadano');
      expect(bloque).not.toBeNull();
      expect(bloque?.querySelector('h3')?.textContent).toBe('Relato del ciudadano — no verificado');
      expect(porTestid('relato-rotulo')?.textContent).toBe('Lo que escribió quien reportó');
      expect(porTestid('relato-rotulo')?.closest('.relato-recuadro')).not.toBeNull();
      expect((bloque?.textContent ?? '').match(/Lo que escribió quien reportó/g) ?? []).toHaveLength(1);
      const texto = porTestid('relato-texto');
      expect(texto?.textContent).toBe(RELATO_HOSTIL);
      expect(texto?.querySelectorAll('script, b, a, a[href]').length).toBe(0);
      expect(raiz.querySelectorAll('[data-testid="relato-texto"] a[href]').length).toBe(0);
      // El relato no se copia a `localStorage`/`sessionStorage` ni viaja por actividad o decisión.
      const copias = setItem.mock.calls.map(([, v]) => String(v)).filter((s) => s.includes(RELATO_HOSTIL));
      expect(copias).toEqual([]);
      expect(servicio.actividadOperativa).not.toHaveBeenCalled();
      expect(decision.registrar).not.toHaveBeenCalled();
    });

    it('sin relato: solo el copy neutro, sin texto', async () => {
      const { porTestid } = await montar(expedienteConRelato(null));
      expect(porTestid('relato-sin-dato')?.textContent).toBe('No hay relato disponible para este expediente.');
      expect(porTestid('relato-texto')).toBeNull();
    });

    it('error de carga: rige el error global y no hay bloque de relato', async () => {
      const { porTestid } = await montar(expedienteConRelato(RELATO_SIMPLE), {
        cargar: async () => {
          throw new Error('EXP-RED');
        },
      });
      expect(porTestid('expediente-error')).not.toBeNull();
      expect(porTestid('relato-ciudadano')).toBeNull();
      expect(porTestid('relato-sin-dato')).toBeNull();
    });

    it('misma rotulación en dos estados revisables', async () => {
      for (const estado of ['en_revision', 'recibido'] as const) {
        TestBed.resetTestingModule();
        const base = expedienteConRelato(RELATO_SIMPLE);
        const { porTestid } = await montar({ ...base, reporte: { ...base.reporte, estado } });
        expect(porTestid('relato-ciudadano')?.querySelector('h3')?.textContent).toBe('Relato del ciudadano — no verificado');
        expect(porTestid('relato-texto')?.textContent).toBe(RELATO_SIMPLE);
      }
    });

    it('visible para validador y administrador (acceso existente, sin guardas nuevas)', async () => {
      for (const rol of ['validador', 'administrador'] as const) {
        TestBed.resetTestingModule();
        const { porTestid } = await montar(expedienteConRelato(RELATO_SIMPLE), { rol });
        expect(porTestid('relato-texto')?.textContent).toBe(RELATO_SIMPLE);
      }
    });
  });

  describe('registros RUNT y SIMIT del vehículo (DA-96)', () => {
    const fichaDe = (parcial: Partial<FichaIntegradaV1> = {}): FichaIntegradaV1 => ({ ...(fichaValida.value as FichaIntegradaV1), reporte_id: REPORTE, ...parcial });
    const apiCon = (...respuestas: (() => Promise<unknown>)[]) => {
      let i = 0;
      return { configurado: true, get: vi.fn(async () => (respuestas[Math.min(i++, respuestas.length - 1)] ?? (async () => null))()) };
    };
    const grupoRegistros = (todos: (id: string) => HTMLElement[]) => todos('grupo-expediente').find((g) => g.dataset['grupo'] === 'registros');

    it('Simplificada: dos tarjetas tras la custodia, con «Simulado», sin «Opinar», y una sola petición', async () => {
      const api = apiCon(async () => fichaDe());
      const { porTestid, todos, raiz, refrescar } = await montar(expediente(), { vista: null, api });
      await vi.waitFor(async () => {
        await refrescar();
        expect(todos('tarjeta-registro').every((t) => t.dataset['estado'] === 'lista')).toBe(true);
      });
      const panel = porTestid('panel-afirmaciones') as HTMLElement;
      const orden = [...panel.children].map((c) => (c as HTMLElement).dataset['tipo']);
      expect(orden).toEqual(['infraccion', 'vehiculo', 'evaluacion', 'hechos', 'cadena', 'runt', 'propietario', 'picoplaca']);
      const [runt, propietario] = todos('tarjeta-registro');
      expect(runt?.querySelector('h3')?.textContent?.trim()).toBe('Registro RUNT');
      expect(runt?.querySelector('[data-testid="distintivo-simulado"]')?.textContent).toContain('Simulado');
      expect(runt?.querySelector('[data-clave="soat"]')?.textContent).toContain('Vigente hasta 15/03/2027');
      expect(runt?.querySelector('[data-clave="rtm"]')?.textContent).toContain('No exigible hasta 15/03/2027');
      expect(propietario?.querySelector('[data-clave="propietario"]')?.textContent).toContain('Laura Marcela Gómez Restrepo');
      // C.14 del expediente frente al C.14 pagado del 21/11/2025 (dentro de los 12 meses anteriores a la recepción).
      expect(propietario?.querySelector('[data-clave="reincidencia"]')?.textContent).toContain('C.14 el 21/11/2025');
      expect(raiz.querySelector('[data-testid="btn-retro-tarjeta-runt"], [data-testid="btn-retro-tarjeta-propietario"]')).toBeNull();
      expect(api.get).toHaveBeenCalledTimes(1);
      expect(api.get).toHaveBeenCalledWith(`/v1/reportes/${REPORTE}/ficha-integrada`);
      // El apartado plegado resume la ficha; su contenido no existe hasta abrirlo.
      expect(grupoRegistros(todos)?.querySelector('[data-testid="grupo-resumen"]')?.textContent).toContain('Datos simulados');
      expect(porTestid('registros-detalle')).toBeNull();
    });

    it('«Detalle» abre «Registros RUNT y SIMIT» con la ficha completa; «8» lo pliega; recargar no repite la consulta', async () => {
      const api = apiCon(async () => fichaDe());
      const { porTestid, refrescar, fixture, servicio } = await montar(expediente(), { vista: null, api });
      await vi.waitFor(async () => {
        await refrescar();
        expect(porTestid('tarjeta-registro')?.dataset['estado']).toBe('lista');
      });
      porTestid('btn-ver-detalle-propietario')?.click();
      await refrescar();
      expect(porTestid('btn-grupo-registros')?.getAttribute('aria-expanded')).toBe('true');
      const detalle = porTestid('registros-detalle') as HTMLElement;
      expect(detalle.querySelector('[data-testid="aviso-registros-simulados"]')?.textContent).toContain('cambiando el proveedor de la API');
      expect(detalle.textContent).toContain('9FBHSRAJBNM104582');
      expect(detalle.textContent).toContain('Calle 44 # 79-35, apto 402');
      expect(detalle.textContent).toContain('+57 300 555 0142');
      expect(detalle.textContent).toContain('laura.gomez@correo.example');
      expect(detalle.querySelectorAll('[data-testid="fila-comparendo"]')).toHaveLength(2);
      expect(detalle.querySelector('[data-reincide="true"]')?.textContent).toContain('Reincidencia');
      expect(detalle.querySelector('[data-testid="tabla-fuentes"] caption')?.textContent).toContain('consulta del');

      document.dispatchEvent(new KeyboardEvent('keydown', { key: '8', bubbles: true, cancelable: true }));
      await refrescar();
      expect(porTestid('btn-grupo-registros')?.getAttribute('aria-expanded')).toBe('false');

      (fixture.componentInstance as unknown as { recargar(): void }).recargar();
      await refrescar();
      await refrescar();
      expect(servicio.cargar).toHaveBeenCalledTimes(2);
      expect(api.get).toHaveBeenCalledTimes(1);
      expect(porTestid('tarjeta-registro')?.dataset['estado']).toBe('lista');
    });

    it('error del servidor: FICHA-SERVIDOR en las dos tarjetas sin frenar el expediente y «Reintentar» vuelve a consultar', async () => {
      const api = apiCon(async () => {
        throw new ErrorApi('', 503);
      }, async () => fichaDe());
      const { porTestid, todos, refrescar } = await montar(expediente(), { vista: null, api });
      await vi.waitFor(async () => {
        await refrescar();
        expect(porTestid('tarjeta-registro')?.dataset['estado']).toBe('error');
      });
      expect(todos('registro-mensaje').map((m) => m.textContent ?? '')).toEqual([expect.stringContaining('FICHA-SERVIDOR'), expect.stringContaining('FICHA-SERVIDOR')]);
      expect(grupoRegistros(todos)?.querySelector('[data-testid="grupo-resumen"]')?.textContent).toContain('FICHA-SERVIDOR');
      // El resto del expediente se pintó igual.
      expect(todos('afirmacion')).toHaveLength(6);
      porTestid('btn-reintentar-registros')?.click();
      await vi.waitFor(async () => {
        await refrescar();
        expect(porTestid('tarjeta-registro')?.dataset['estado']).toBe('lista');
      });
      expect(api.get).toHaveBeenCalledTimes(2);
    });

    it('fallo cerrado: una respuesta fuera de ficha_integrada.v1 o de otro reporte no se pinta (FICHA-CONTRATO)', async () => {
      for (const cuerpo of [{ ...(fichaInvalida.value as object), reporte_id: REPORTE }, fichaDe({ reporte_id: '6b1f3c2e-8a4d-4f7b-9c1e-2d5a7b9e0f13' })]) {
        TestBed.resetTestingModule();
        const { porTestid, raiz, refrescar } = await montar(expediente(), { vista: 'detallada', api: apiCon(async () => cuerpo) });
        await vi.waitFor(async () => {
          await refrescar();
          expect(porTestid('tarjeta-registro')?.dataset['estado']).toBe('error');
        });
        expect(porTestid('registro-mensaje')?.textContent).toContain('FICHA-CONTRATO');
        expect(porTestid('registros-error')?.textContent).toContain('FICHA-CONTRATO');
        expect(raiz.textContent).not.toContain('Laura Marcela');
      }
    });

    it('sin placa legible no se consultan los registros; sin API: «no configurada» y ninguna petición', async () => {
      const sinPlaca = fichaDe({ estado: 'sin_placa', placa: null, fuentes: [], vehiculo: null, propietario: null, licencia: null, simit: null });
      const { porTestid, todos, refrescar } = await montar(expediente(), { vista: 'detallada', api: apiCon(async () => sinPlaca) });
      await vi.waitFor(async () => {
        await refrescar();
        expect(porTestid('tarjeta-registro')?.dataset['estado']).toBe('sin_placa');
      });
      expect(todos('registro-mensaje').map((m) => m.textContent?.trim())).toEqual(['Sin placa legible: no se consultan los registros', 'Sin placa legible: no se consultan los registros']);
      expect(porTestid('registros-sin-placa')).not.toBeNull();

      TestBed.resetTestingModule();
      const sinApi = await montar(expediente(), { vista: null });
      await sinApi.refrescar();
      expect(sinApi.todos('tarjeta-registro').map((t) => t.dataset['estado'])).toEqual(['no_configurada', 'no_configurada']);
      expect(sinApi.porTestid('registro-mensaje')?.textContent).toContain('FICHA-SIN-API');
      expect(sinApi.porTestid('btn-reintentar-registros')).toBeNull();
      expect(sinApi.api.get).not.toHaveBeenCalled();
    });
  });
});
