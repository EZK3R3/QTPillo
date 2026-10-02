import { TestBed } from '@angular/core/testing';
import type { Item } from '@contratos/generated/ts/retroalimentacion_expediente.v1';
import type { RetroalimentacionSolicitudV1 } from '@contratos/generated/ts/retroalimentacion_solicitud.v1';
import { vi } from 'vitest';

import { DecisionService } from '../servicios/decision.service';
import { RetroalimentacionService } from '../servicios/retroalimentacion.service';
import type { TarjetaAfirmacion } from './afirmaciones.logica';
import { ControlesRetroComponent } from './controles-retro.component';
import { RetroalimentacionEquipoComponent } from './retroalimentacion-equipo.component';
import { RetroalimentacionEstado } from './retroalimentacion.estado';
import type { ObjetivoRetro, ValorSistemaRetro } from './retroalimentacion.logica';
import { TarjetaAfirmacionComponent } from './tarjeta-afirmacion.component';

/**
 * Retroalimentación en la mesa (DA-89): ✓/✗/✎ por afirmación, editores en línea (placa normalizada con vista previa
 * o «Ilegible», código y literal del catálogo vigente), «Guardar» como única escritura, estados con RET-*, «Opinar»
 * en la tarjeta solo en un reporte ajeno y el apartado 7 sin identificar a nadie. Servicios doblados.
 */

const REPORTE = '5e8d1c2b-7a6f-4e3d-9c1b-0a2f3e4d5c6b';
const VEHICULO = '0b6f8e1a-3c2d-4e5f-8a9b-1c2d3e4f5a6b';
const CLASIFICACION = '1c7a9f2b-4d3e-4f6a-9b0c-2d3e4f5a6b7c';
const PLACA: ObjetivoRetro = { campo: 'placa', objetivo_tipo: 'vehiculo', objetivo_id: VEHICULO, objetivo_clave: null, objetivo_evidencia_id: null };
const INFRACCION: ObjetivoRetro = { campo: 'infraccion', objetivo_tipo: 'clasificacion', objetivo_id: CLASIFICACION, objetivo_clave: null, objetivo_evidencia_id: null };

const item = (cambio: Partial<Item> = {}): Item => ({
  id: '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  campo: 'placa',
  objetivo_tipo: 'vehiculo',
  objetivo_id: VEHICULO,
  objetivo_clave: null,
  objetivo_evidencia_id: null,
  fuente: 'ocr',
  veredicto: 'incorrecto',
  valor_sistema: null,
  valor_corregido: { placa: 'ABC12D' },
  placa_distancia: 1,
  placa_forma_valida: true,
  comentario: 'Confundió la última letra.',
  es_propia: true,
  vigente: true,
  reemplaza_id: null,
  creado_en: '2026-10-01T14:00:00Z',
  anonimizada: false,
  ...cambio,
});

async function preparar(opciones: { items?: Item[]; propio?: boolean; disponible?: boolean; registrar?: (s: RetroalimentacionSolicitudV1) => Promise<Item> } = {}) {
  const servicio = {
    disponible: opciones.disponible ?? true,
    listar: vi.fn(async () => ({ version: 1, reporte_id: REPORTE, generado_en: '2026-10-01T14:05:00Z', items: opciones.items ?? [] })),
    registrar: vi.fn<(s: RetroalimentacionSolicitudV1) => Promise<Item>>(
      opciones.registrar ?? (async (s) => item({ id: 'nuevo', campo: s.campo, veredicto: s.veredicto, valor_corregido: s.valor_corregido, objetivo_tipo: s.objetivo_tipo, objetivo_id: s.objetivo_id })),
    ),
  };
  const decisiones = {
    catalogo: vi.fn(async () => [
      { codigo: 'C.02', descripcion: 'Estacionar un vehículo en sitios prohibidos', verificado: true, literales: [{ literal: 'a', descripcion: 'Sobre andenes', verificado: true }] },
      { codigo: 'C.14', descripcion: 'Transitar en horarios no permitidos', verificado: true, literales: [] },
    ]),
  };
  TestBed.configureTestingModule({
    providers: [RetroalimentacionEstado, { provide: RetroalimentacionService, useValue: servicio }, { provide: DecisionService, useValue: decisiones }],
  });
  const estado = TestBed.inject(RetroalimentacionEstado);
  await estado.cargar(REPORTE, opciones.propio ?? false);
  return { estado, servicio, decisiones };
}

async function pintarControles(objetivo: ObjetivoRetro, sistema: ValorSistemaRetro | null = null) {
  const fixture = TestBed.createComponent(ControlesRetroComponent);
  fixture.componentRef.setInput('objetivo', objetivo);
  fixture.componentRef.setInput('rotulo', objetivo.campo === 'placa' ? 'Placa' : 'Infracción propuesta');
  fixture.componentRef.setInput('sistema', sistema);
  const raiz = fixture.nativeElement as HTMLElement;
  const refrescar = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await refrescar();
  const q = <T extends HTMLElement = HTMLElement>(testid: string) => raiz.querySelector<T>(`[data-testid="${testid}"]`);
  const escribir = async (testid: string, valor: string) => {
    const el = q<HTMLInputElement>(testid) as HTMLInputElement;
    el.value = valor;
    el.dispatchEvent(new Event('input'));
    await refrescar();
  };
  const elegir = async (testid: string, valor: string) => {
    const el = q<HTMLSelectElement>(testid) as HTMLSelectElement;
    el.value = valor;
    el.dispatchEvent(new Event('change'));
    await refrescar();
  };
  /** Espera a que la cadena asíncrona de guardar termine (zoneless: whenStable no espera las promesas del servicio). */
  const hasta = (afirmar: () => void) =>
    vi.waitFor(async () => {
      await refrescar();
      afirmar();
    });
  return { fixture, raiz, q, refrescar, escribir, elegir, hasta };
}

describe('ControlesRetroComponent', () => {
  it('✎ abre el editor de la placa: normaliza, muestra la vista previa, bloquea formas inválidas y guarda solo con «Guardar»', async () => {
    const { servicio } = await preparar();
    const c = await pintarControles(PLACA, { placa: 'eom273' });
    expect(c.q('btn-retro-correcto')?.getAttribute('aria-label')).toBe('Correcto: Placa');
    expect(c.q('btn-retro-incorrecto')).not.toBeNull();
    expect(c.q('editor-retro')).toBeNull();
    c.q('btn-retro-corregir')?.click();
    await c.refrescar();
    expect(c.q('editor-retro')).not.toBeNull();
    expect(c.q('control-retro-veredicto')?.querySelector('[aria-checked="true"]')?.textContent?.trim()).toBe('Parcialmente correcto');
    expect(c.q<HTMLInputElement>('input-retro-placa')?.value).toBe('EOM273');
    await c.escribir('input-retro-placa', 'ab-1');
    expect(c.q<HTMLInputElement>('input-retro-placa')?.value).toBe('AB1');
    expect(c.q('retro-placa-vista-previa')).toBeNull();
    expect(c.q<HTMLButtonElement>('btn-retro-guardar')?.disabled).toBe(true);
    expect(c.q('retro-pendientes')?.textContent).toContain('tres letras');
    await c.escribir('input-retro-placa', 'abc 12-d');
    expect(c.q('retro-placa-vista-previa')?.textContent).toContain('ABC');
    expect(c.q<HTMLButtonElement>('btn-retro-guardar')?.disabled).toBe(false);
    expect(servicio.registrar).not.toHaveBeenCalled();
    await c.escribir('input-retro-comentario', '  Última letra  ');
    c.q('btn-retro-guardar')?.click();
    await c.refrescar();
    expect(servicio.registrar).toHaveBeenCalledTimes(1);
    expect(servicio.registrar.mock.calls[0]?.[0]).toMatchObject({ campo: 'placa', veredicto: 'parcial', valor_corregido: { placa: 'ABC12D' }, comentario: 'Última letra', reemplaza_id: null });
    await c.hasta(() => expect(c.q('editor-retro')).toBeNull());
    expect(c.q('retro-estado')?.dataset['estado']).toBe('guardado');
    expect(c.q('retro-mi-opinion')?.textContent).toContain('Parcialmente correcto');
  });

  it('«Ilegible» reemplaza la placa; ✓ guarda sin valor; volver a pulsar el mismo botón cierra el editor', async () => {
    const { servicio } = await preparar();
    const c = await pintarControles(PLACA);
    c.q('btn-retro-incorrecto')?.click();
    await c.refrescar();
    const ilegible = c.q<HTMLInputElement>('chk-retro-ilegible') as HTMLInputElement;
    ilegible.checked = true;
    ilegible.dispatchEvent(new Event('change'));
    await c.refrescar();
    expect(c.q<HTMLInputElement>('input-retro-placa')?.disabled).toBe(true);
    expect(c.q<HTMLButtonElement>('btn-retro-guardar')?.disabled).toBe(false);
    c.q('btn-retro-incorrecto')?.click();
    await c.refrescar();
    expect(c.q('editor-retro')).toBeNull();
    c.q('btn-retro-correcto')?.click();
    await c.refrescar();
    expect(c.q('input-retro-placa')).toBeNull();
    c.q('btn-retro-guardar')?.click();
    await c.refrescar();
    expect(servicio.registrar.mock.calls[0]?.[0]).toMatchObject({ veredicto: 'correcto', valor_corregido: null });
  });

  it('infracción: código y literal del catálogo vigente; el literal es obligatorio si el código lo tiene', async () => {
    const { servicio, decisiones } = await preparar();
    const c = await pintarControles(INFRACCION, { codigo: 'C.14', literal: null });
    c.q('btn-retro-incorrecto')?.click();
    await c.refrescar();
    expect(decisiones.catalogo).toHaveBeenCalledTimes(1);
    await c.hasta(() => expect(c.q<HTMLSelectElement>('select-retro-codigo')?.options.length).toBe(3));
    const opciones = [...(c.q<HTMLSelectElement>('select-retro-codigo')?.options ?? [])].map((o) => o.value);
    expect(opciones).toEqual(['', 'C.02', 'C.14']);
    await c.elegir('select-retro-codigo', 'C.02');
    expect(c.q('select-retro-literal')).not.toBeNull();
    expect(c.q<HTMLButtonElement>('btn-retro-guardar')?.disabled).toBe(true);
    await c.elegir('select-retro-literal', 'a');
    c.q('btn-retro-guardar')?.click();
    await c.refrescar();
    expect(servicio.registrar.mock.calls[0]?.[0]).toMatchObject({ campo: 'infraccion', objetivo_tipo: 'clasificacion', veredicto: 'incorrecto', valor_corregido: { codigo: 'C.02', literal: 'a' } });
  });

  it('el error de la base queda a la vista con su RET-* y el editor sigue abierto', async () => {
    await preparar({ registrar: async () => Promise.reject({ code: 'P0001', message: 'retroalimentacion_estado_invalido: purgado' }) });
    const c = await pintarControles(PLACA);
    c.q('btn-retro-correcto')?.click();
    await c.refrescar();
    c.q('btn-retro-guardar')?.click();
    await c.refrescar();
    await c.hasta(() => expect(c.q('retro-estado')?.dataset['estado']).toBe('error'));
    expect(c.q('retro-error')?.textContent).toContain('RET-ESTADO');
    expect(c.q('editor-retro')).not.toBeNull();
    c.q('btn-retro-cancelar')?.click();
    await c.refrescar();
    expect(c.q('editor-retro')).toBeNull();
  });

  it('editores por campo: tipo, color, marca, hecho y autenticidad', async () => {
    const { servicio } = await preparar();
    const campos: readonly [ObjetivoRetro, ValorSistemaRetro | null, (c: Awaited<ReturnType<typeof pintarControles>>) => Promise<void>, unknown][] = [
      [{ ...PLACA, campo: 'tipo_vehiculo' }, { tipo: 'carro' }, (c) => c.elegir('select-retro-tipo', 'moto'), { tipo: 'moto' }],
      [{ ...PLACA, campo: 'color' }, { color: 'rojo' }, (c) => c.elegir('select-retro-color', 'marron'), { color: 'marron' }],
      [{ ...PLACA, campo: 'marca' }, { marca: 'Mazda' }, (c) => c.escribir('input-retro-marca', 'Renault'), { marca: 'Renault' }],
      [{ ...PLACA, campo: 'hecho_visual', objetivo_tipo: 'hecho' }, { hechoClave: 'calzada.bloqueada', hechoValor: true }, (c) => c.elegir('select-retro-hecho', 'false'), { valor: false }],
      [{ ...PLACA, campo: 'hecho_visual', objetivo_tipo: 'hecho' }, { hechoClave: 'vehiculo.posicion', hechoValor: 'anden' }, (c) => c.elegir('select-retro-hecho', 'calzada'), { valor: 'calzada' }],
      [{ ...PLACA, campo: 'hecho_visual', objetivo_tipo: 'hecho' }, { hechoClave: 'personas.cantidad', hechoValor: 2 }, (c) => c.escribir('input-retro-hecho', '3'), { valor: 3 }],
      [{ ...PLACA, campo: 'evaluacion_autenticidad', objetivo_tipo: 'score' }, null, (c) => c.elegir('select-retro-autenticidad', 'manipulada'), { autenticidad: 'manipulada' }],
    ];
    for (const [objetivo, sistema, editar, esperado] of campos) {
      servicio.registrar.mockClear();
      const c = await pintarControles(objetivo, sistema);
      c.q('btn-retro-incorrecto')?.click();
      await c.refrescar();
      await editar(c);
      expect(c.q<HTMLButtonElement>('btn-retro-guardar')?.disabled, objetivo.campo).toBe(false);
      c.q('btn-retro-guardar')?.click();
      await c.refrescar();
      expect(servicio.registrar.mock.calls[0]?.[0].valor_corregido, objetivo.campo).toEqual(esperado);
      c.fixture.destroy();
    }
  });

  it('«Indeterminado» en un hecho deshabilita el valor', async () => {
    const { servicio } = await preparar();
    const c = await pintarControles({ ...PLACA, campo: 'hecho_visual', objetivo_tipo: 'hecho' }, { hechoClave: 'conductor.casco', hechoValor: 'presente' });
    c.q('btn-retro-incorrecto')?.click();
    await c.refrescar();
    await c.elegir('select-retro-hecho', '');
    expect(c.q<HTMLButtonElement>('btn-retro-guardar')?.disabled).toBe(true);
    const chk = c.q<HTMLInputElement>('chk-retro-indeterminado') as HTMLInputElement;
    chk.checked = true;
    chk.dispatchEvent(new Event('change'));
    await c.refrescar();
    expect(c.q<HTMLSelectElement>('select-retro-hecho')?.disabled).toBe(true);
    c.q('btn-retro-guardar')?.click();
    await c.refrescar();
    expect(servicio.registrar.mock.calls[0]?.[0].valor_corregido).toEqual({ indeterminado: true });
  });
});

describe('RetroalimentacionEquipoComponent', () => {
  async function pintar() {
    const fixture = TestBed.createComponent(RetroalimentacionEquipoComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('lista primero lo vigente, con «Tú» u «Otra persona del equipo», sin ids de personas', async () => {
    await preparar({
      items: [
        item({ id: 'a', vigente: false, creado_en: '2026-10-01T13:00:00Z' }),
        item({ id: 'b', es_propia: false, comentario: null, valor_corregido: null, veredicto: 'correcto', campo: 'infraccion', objetivo_tipo: 'clasificacion' }),
        item({ id: 'c', comentario: null, anonimizada: true }),
      ],
    });
    const raiz = await pintar();
    const filas = [...raiz.querySelectorAll<HTMLElement>('[data-testid="retro-item"]')];
    expect(filas.map((f) => f.dataset['vigente'])).toEqual(['true', 'true', 'false']);
    expect(filas.map((f) => f.querySelector('[data-testid="retro-autor"]')?.textContent)).toEqual(['Otra persona del equipo', 'Tú', 'Tú']);
    expect(filas[2]?.textContent).toContain('Reemplazada');
    expect(raiz.textContent).toContain('Comentario retirado');
    expect(raiz.querySelector('[data-testid="retro-valor"]')?.textContent).toBe('ABC12D');
    expect(raiz.innerHTML).not.toContain('validador_id');
  });

  it('vacía, reporte propio y no disponible', async () => {
    await preparar({ propio: true });
    let raiz = await pintar();
    expect(raiz.querySelector('[data-testid="retro-vacia"]')).not.toBeNull();
    expect(raiz.querySelector('[data-testid="retro-reporte-propio"]')).not.toBeNull();
    TestBed.resetTestingModule();
    await preparar({ disponible: false });
    raiz = await pintar();
    expect(raiz.querySelector('[data-testid="retro-no-disponible"]')).not.toBeNull();
  });
});

describe('«Opinar» en la tarjeta', () => {
  const TARJETA: TarjetaAfirmacion = {
    tipo: 'vehiculo',
    titulo: 'Vehículo',
    grupo: 'vehiculo',
    vacia: false,
    mensajeVacio: '',
    integra: null,
    afirmaciones: [
      { clave: 'placa', rotulo: 'Placa', valor: 'EOM273', descripcion: null, fuente: null, confianza: 0.9, tono: 'neutro', formato: 'placa', medidor: null, marcas: [], objetivo: PLACA, sistema: { placa: 'EOM273' } },
      { clave: 'registro', rotulo: 'Registro del vehículo', valor: 'Coincide con el registro', descripcion: null, fuente: null, confianza: null, tono: 'ok', formato: 'texto', medidor: null, marcas: [], objetivo: null, sistema: null },
    ],
  };

  async function pintar() {
    const fixture = TestBed.createComponent(TarjetaAfirmacionComponent);
    fixture.componentRef.setInput('tarjeta', TARJETA);
    fixture.detectChanges();
    await fixture.whenStable();
    const raiz = fixture.nativeElement as HTMLElement;
    return {
      raiz,
      refrescar: async () => {
        fixture.detectChanges();
        await fixture.whenStable();
      },
    };
  }

  it('en un reporte ajeno muestra los controles solo en las líneas con objetivo y la opinión propia plegada', async () => {
    await preparar({ items: [item({ veredicto: 'correcto', valor_corregido: null })] });
    const { raiz, refrescar } = await pintar();
    const boton = raiz.querySelector<HTMLButtonElement>('[data-testid="btn-retro-tarjeta-vehiculo"]') as HTMLButtonElement;
    expect(boton.getAttribute('aria-pressed')).toBe('false');
    expect(raiz.querySelector('[data-testid="afirmacion-mi-opinion"]')?.textContent).toContain('Correcto');
    boton.click();
    await refrescar();
    expect(boton.getAttribute('aria-pressed')).toBe('true');
    expect([...raiz.querySelectorAll<HTMLElement>('qx-controles-retro')].map((c) => c.dataset['campo'])).toEqual(['placa']);
    expect(raiz.querySelector('[data-clave="registro"] qx-controles-retro')).toBeNull();
  });

  it('en un reporte propio o sin la función no hay «Opinar»', async () => {
    await preparar({ propio: true });
    let { raiz } = await pintar();
    expect(raiz.querySelector('[data-testid="btn-retro-tarjeta-vehiculo"]')).toBeNull();
    TestBed.resetTestingModule();
    await preparar({ disponible: false });
    ({ raiz } = await pintar());
    expect(raiz.querySelector('[data-testid="btn-retro-tarjeta-vehiculo"]')).toBeNull();
  });

  it('sin el estado de retroalimentación (fuera del expediente) la tarjeta se pinta igual', async () => {
    const fixture = TestBed.createComponent(TarjetaAfirmacionComponent);
    fixture.componentRef.setInput('tarjeta', TARJETA);
    fixture.detectChanges();
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="btn-retro-tarjeta-vehiculo"]')).toBeNull();
  });
});
