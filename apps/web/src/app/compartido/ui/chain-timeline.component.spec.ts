import { TestBed } from '@angular/core/testing';
import type { DecisionRegistradaV1 } from '@contratos/generated/ts/decision_registrada.v1';

import type { VerificacionFirma } from '../custodia/firma.logica';
import { ChainTimelineComponent, estadoPunto, type EventoAuditoriaVista, type EventoCustodiaVista, type IntegridadCadena, type SelloVista } from './chain-timeline.component';
import { presentacionFirma } from './evento-custodia.component';

/**
 * E10.2 / A4 / T15 — `ChainTimeline`: integridad (la base) y firma (el navegador) por separado; solo
 * `decision_registrada` se firma y una decisión sin firma es un aviso, no una alarma; cada firma se pinta con el
 * resultado de la verificación Ed25519 del navegador (✓ con kid y huella, ✗ como alarma, «verificando»); el payload se
 * traduce con la guía de eventos; los sellos se explican; y la respuesta inmediata de la API (`decision_registrada.v1`)
 * se muestra aparte hasta que la recarga trae el mismo evento desde `custodia_eventos`.
 */

const EVENTO_1: EventoCustodiaVista = {
  secuencia: 1,
  accion: 'reporte_creado',
  actorTipo: 'ciudadano',
  ocurridoEn: '2026-09-14T14:00:00Z',
  hash: 'b'.repeat(64),
  firmado: false,
  payload: { origen_captura: 'live', ciudad_id: '05001' },
};
const EVENTO_2: EventoCustodiaVista = {
  secuencia: 2,
  accion: 'score_calculado',
  actorTipo: 'ia',
  ocurridoEn: '2026-09-14T14:05:00Z',
  hash: 'c'.repeat(64),
  firmado: false,
  payload: { score_id: 's1', score_x100: 8000, decision_umbral: 'aceptar' },
};
const DECISION: EventoCustodiaVista = {
  secuencia: 3,
  accion: 'decision_registrada',
  actorTipo: 'validador',
  ocurridoEn: '2026-09-14T15:00:00Z',
  hash: 'd'.repeat(64),
  firmado: true,
  claveFirmaId: 'k1',
  payload: { accion: 'rechazar', categoria: 'no_es_infraccion', via: 'api', hash_motivo: 'e'.repeat(64) },
};
const EVENTOS: readonly EventoCustodiaVista[] = [EVENTO_1, EVENTO_2];

const INTEGRA: IntegridadCadena = { integra: true, eventos: 2, primeraRuptura: null, hashCabeza: 'c'.repeat(64) };
const VALIDA: VerificacionFirma = { estado: 'valida', kid: 'api-local-t19a', huella: '0123456789abcdef'.repeat(4), motor: 'webcrypto' };

function registrada(parcial: Partial<DecisionRegistradaV1> = {}): DecisionRegistradaV1 {
  return {
    decision_id: '99999999-9999-4999-8999-999999999999',
    reporte_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    accion: 'rechazar',
    estado_reporte: 'rechazado',
    creado_en: '2026-09-14T15:00:00Z',
    custodia: { evento_id: 41, secuencia: 3, hash: 'd'.repeat(64) },
    firma: { estado: 'firmada', motivo: null, clave_firma_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', huella: 'ab'.repeat(16) },
    sello: { estado: 'pendiente', sello_id: null, proveedor: 'opentimestamps', enviado_a_calendario: false },
    ...parcial,
  };
}

interface Entradas {
  eventos: readonly EventoCustodiaVista[];
  integridad?: IntegridadCadena | null;
  inmediata?: DecisionRegistradaV1 | null;
  firmas?: Readonly<Record<number, VerificacionFirma>> | null;
  sellos?: readonly SelloVista[];
  auditoria?: readonly EventoAuditoriaVista[];
  totalAuditoria?: number;
  cadenaExpandida?: boolean;
  actividadExpandida?: boolean;
}

async function pintar(entradas: Entradas) {
  const fixture = TestBed.createComponent(ChainTimelineComponent);
  fixture.componentRef.setInput('eventos', entradas.eventos);
  fixture.componentRef.setInput('integridad', entradas.integridad ?? null);
  fixture.componentRef.setInput('inmediata', entradas.inmediata ?? null);
  fixture.componentRef.setInput('firmas', entradas.firmas === undefined ? {} : entradas.firmas);
  fixture.componentRef.setInput('sellos', entradas.sellos ?? []);
  fixture.componentRef.setInput('auditoria', entradas.auditoria ?? []);
  fixture.componentRef.setInput('totalAuditoria', entradas.totalAuditoria ?? 0);
  fixture.componentRef.setInput('cadenaExpandida', entradas.cadenaExpandida ?? false);
  fixture.componentRef.setInput('actividadExpandida', entradas.actividadExpandida ?? false);
  fixture.componentRef.setInput('contexto', { numeroExpediente: 'QTP-2026-000342', origenCaptura: 'live', scoreVigente: { id: 's1', score: 80 } });
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    raiz,
    porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`),
    todos: (id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)],
  };
}

describe('ChainTimelineComponent', () => {
  it('sin decisiones ni sello no hay tarjetas de garantía: la banda es la única afirmación de integridad', async () => {
    const { porTestid, todos, raiz } = await pintar({ eventos: EVENTOS, integridad: INTEGRA });
    expect(todos('evento-custodia')).toHaveLength(2);
    expect(todos('evento-sin-firma')).toHaveLength(0);
    expect(todos('evento-firmado')).toHaveLength(0);
    expect(porTestid('cadena-firma')).toBeNull();
    expect(porTestid('cadena-sellos')).toBeNull();
    expect(raiz.textContent).not.toContain(['Historial', 'sin', 'alteraciones'].join(' '));
    expect(raiz.textContent).not.toContain(['nada', 'se', 'borró'].join(' '));
    expect(porTestid('cadena-integra')).not.toBeNull();
    expect(todos('evento-custodia').map((e) => e.getAttribute('role'))).toEqual(['listitem', 'listitem']);
  });

  it('decision_registrada sin firma: aviso (la API no tenía clave), no alarma', async () => {
    const { porTestid, todos } = await pintar({ eventos: [...EVENTOS, { ...DECISION, firmado: false }], integridad: INTEGRA });
    expect(todos('evento-sin-firma')).toHaveLength(1);
    expect(porTestid('cadena-firma')?.textContent?.trim()).toBe('Sin firma');
    expect(porTestid('cadena-firma-alarma')).toBeNull();
    expect(todos('evento-custodia')[2]?.dataset['alarma']).toBeUndefined();
  });

  it('firma comprobada en el navegador: ✓ sin exponer kid ni huella; resumen «Decisiones con firma comprobada: 1/1»', async () => {
    const { porTestid, todos } = await pintar({ eventos: [...EVENTOS, DECISION], integridad: { ...INTEGRA, eventos: 3 }, firmas: { 3: VALIDA } });
    expect(todos('evento-firmado')).toHaveLength(1);
    expect(porTestid('firma-verificada')?.textContent).toContain('Firma comprobada ✓');
    expect(porTestid('evento-firmado')?.textContent).not.toContain('api-local-t19a');
    expect(porTestid('evento-firmado')?.textContent).not.toContain('01234567');
    expect(porTestid('cadena-firma')?.textContent?.trim()).toBe('Decisiones con firma comprobada: 1/1.');
  });

  it('firma inválida: ✗, alarma visible en el evento y en el resumen', async () => {
    const { porTestid, todos } = await pintar({
      eventos: [...EVENTOS, DECISION],
      firmas: { 3: { ...VALIDA, estado: 'invalida' } },
    });
    expect(porTestid('firma-invalida')?.textContent).toContain('La firma presenta una alerta ✗');
    expect(todos('evento-custodia')[2]?.dataset['alarma']).toBe('true');
    expect(porTestid('cadena-firma-alarma')?.textContent).toContain('Un evento firmado tiene una alarma');
    expect(porTestid('cadena-firma')?.textContent).toContain('con alerta: 1');
  });

  it('firma válida con clave fuera de vigencia: ⚠ y alarma (R-F4-01)', async () => {
    const { porTestid, todos } = await pintar({ eventos: [...EVENTOS, DECISION], firmas: { 3: { ...VALIDA, estado: 'clave_fuera_de_vigencia' } } });
    expect(porTestid('firma-fuera-de-vigencia')?.textContent).toContain('La firma presenta una alerta ⚠');
    expect(todos('evento-custodia')[2]?.dataset['alarma']).toBe('true');
    expect(porTestid('cadena-firma-alarma')).not.toBeNull();
  });

  it('mientras verifica dice «Firma sin comprobar aún»; sin clave dice que no se pudo comprobar (aviso, no alarma)', async () => {
    const verificando = await pintar({ eventos: [DECISION] });
    expect(verificando.porTestid('firma-verificando')?.textContent).toContain('Firma sin comprobar aún');
    expect(verificando.porTestid('cadena-firma')?.textContent).toContain('pendientes: 1');
    TestBed.resetTestingModule();
    const sinClave = await pintar({ eventos: [DECISION], firmas: { 3: { estado: 'clave_desconocida', kid: null, huella: null, motor: null } } });
    expect(sinClave.porTestid('firma-no-verificable')?.textContent).toContain('No se pudo comprobar la firma');
    expect(sinClave.porTestid('cadena-firma-alarma')).toBeNull();
  });

  it('«Qué ocurrió» despliega la guía del evento en lenguaje de revisión, el payload traducido y las alarmas comprobables', async () => {
    const roto: EventoCustodiaVista = { ...EVENTO_2, secuencia: 2, payload: { score_id: 's1', score_x100: 4000 } };
    const { todos } = await pintar({ eventos: [EVENTO_1, roto, DECISION], firmas: { 3: VALIDA } });
    const [creado, score, decision] = todos('evento-detalle');
    expect(creado?.textContent).toContain('Se creó el expediente');
    expect(creado?.textContent).toContain('Qué comprobar');
    expect(creado?.textContent).toContain('Cuándo pedir ayuda');
    expect(creado?.textContent).toContain('Cámara en vivo');
    expect(creado?.textContent).toContain('Este evento no se firma');
    expect(score?.textContent).toContain('no es el de la score card');
    expect(todos('evento-alarma')).toHaveLength(1);
    expect(decision?.textContent).toContain('Servicio de custodia');
    expect(decision?.textContent).not.toContain('Huella del motivo');
    expect(decision?.textContent).not.toContain('motivo sintético');
  });

  it('sellos traducidos: pendiente no es alarma, confirmado con fecha, fallido con qué hacer', async () => {
    const sellos: SelloVista[] = [
      { id: 's1', objetivo: 'expediente', proveedor: 'opentimestamps', estado: 'pendiente', solicitadoEn: '2026-09-14T15:00:00Z', confirmadoEn: null },
      { id: 's2', objetivo: 'expediente', proveedor: 'opentimestamps', estado: 'confirmado', solicitadoEn: '2026-09-14T15:00:00Z', confirmadoEn: '2026-09-14T19:00:00Z' },
      { id: 's3', objetivo: 'evidencia', proveedor: 'opentimestamps', estado: 'fallido', solicitadoEn: '2026-09-14T15:00:00Z', confirmadoEn: null },
    ];
    const { porTestid } = await pintar({ eventos: EVENTOS, sellos });
    expect(porTestid('sello-pendiente')?.textContent).toContain('pendiente no es una alarma');
    expect(porTestid('sello-confirmado')?.textContent).toContain('confirmado');
    expect(porTestid('sello-fallido')?.textContent).toContain('reintentarlo');
  });

  it('sin eventos el resumen de firma queda «Pendiente» y no hay lista', async () => {
    const { porTestid, raiz } = await pintar({ eventos: [] });
    expect(porTestid('cadena-firma')).toBeNull();
    expect(porTestid('cadena-sin-verificar')).not.toBeNull();
    expect(raiz.textContent).toContain('La cadena todavía no tiene eventos visibles.');
  });

  it('cadena rota con firma en alarma y sello fallido: avisos accionables y firma/sello separados', async () => {
    const rota: IntegridadCadena = { integra: false, eventos: 3, primeraRuptura: 2, hashCabeza: null };
    const { porTestid, raiz } = await pintar({
      eventos: [...EVENTOS, DECISION],
      integridad: rota,
      firmas: { 3: { ...VALIDA, estado: 'invalida' } },
      sellos: [{ id: 's3', objetivo: 'expediente', proveedor: 'opentimestamps', estado: 'fallido', solicitadoEn: '2026-09-14T15:00:00Z', confirmadoEn: null }],
    });
    expect(porTestid('cadena-rota')?.textContent).toContain('No decidas');
    expect(raiz.textContent).not.toContain(['nada', 'se', 'borró'].join(' '));
    expect(raiz.textContent).not.toContain(['sin', 'alteraciones'].join(' '));
    expect(porTestid('cadena-firma-alarma')?.textContent).toContain('escala a administración');
    expect(porTestid('sello-fallido')?.textContent).toContain('reintentarlo');
    expect(porTestid('cadena-firma')?.textContent).toContain('con alerta: 1');
    expect(porTestid('cadena-sellos')).not.toBeNull();
  });

  it('el límite de 200 registros se declara también cuando no hay actividad operativa', async () => {
    const vacia = await pintar({ eventos: EVENTOS });
    expect(vacia.raiz.textContent).toContain('Sin actividad operativa registrada.');
    expect(vacia.porTestid('actividad-limite')?.textContent).toContain('200 registros cargados');
    expect(vacia.porTestid('actividad-limite')?.textContent).toContain('no es el historial completo');

    TestBed.resetTestingModule();
    const conActividad = await pintar({
      eventos: EVENTOS,
      auditoria: [{ id: 'a1', accion: 'verify.publico', actorTipo: 'validador', ocurridoEn: '2026-09-14T15:00:00Z', resultado: 'ok' }],
    });
    expect(conActividad.porTestid('auditoria-operativa')).not.toBeNull();
    expect(conActividad.porTestid('actividad-limite')?.textContent).toContain('no es el historial completo');
  });

  it('muestra la decisión registrada por la API como confirmación inmediata con firma y sello, aparte de la cadena', async () => {
    const { porTestid, todos } = await pintar({ eventos: EVENTOS, integridad: INTEGRA, inmediata: registrada() });
    const inmediato = porTestid('evento-custodia-inmediato');
    expect(inmediato).not.toBeNull();
    expect(inmediato?.textContent).toContain('#3');
    expect(inmediato?.textContent).toContain('Decisión registrada');
    expect(inmediato?.textContent).toContain('confirmación inmediata de la API');
    expect(porTestid('inmediato-firma')?.textContent?.trim()).toBe('Firmada');
    expect(porTestid('inmediato-sello')?.textContent?.trim()).toBe('Sello de tiempo solicitado');
    expect(inmediato?.dataset['estado']).toBe('sin-verificar');
    expect(todos('evento-custodia')).toHaveLength(2);
  });

  it('firma pendiente y sello no solicitado se muestran tal cual', async () => {
    const { porTestid } = await pintar({
      eventos: EVENTOS,
      inmediata: registrada({
        firma: { estado: 'pendiente', motivo: 'clave_no_registrada', clave_firma_id: null, huella: null },
        sello: { estado: 'no_solicitado', sello_id: null, proveedor: null, enviado_a_calendario: false },
      }),
    });
    expect(porTestid('inmediato-firma')?.textContent?.trim()).toBe('Firma pendiente');
    expect(porTestid('inmediato-sello')?.textContent?.trim()).toBe('Sello de tiempo no solicitado');
  });

  it('cuando la recarga trae el mismo evento (misma secuencia o hash) la confirmación inmediata desaparece: la base es la fuente', async () => {
    const decision = registrada();
    const { porTestid, todos } = await pintar({ eventos: [...EVENTOS, DECISION], integridad: { ...INTEGRA, eventos: 3 }, inmediata: decision });
    expect(porTestid('evento-custodia-inmediato')).toBeNull();
    expect(todos('evento-custodia')).toHaveLength(3);
    expect(todos('evento-firmado')).toHaveLength(1);

    TestBed.resetTestingModule();
    const porHash = await pintar({ eventos: [...EVENTOS, { ...DECISION, secuencia: 9 }], inmediata: decision });
    expect(porHash.porTestid('evento-custodia-inmediato')).toBeNull();
  });

  it('estadoPunto: verde antes de la ruptura, rojo desde ella, neutro sin verificación', () => {
    expect(estadoPunto(1, null)).toBe('sin-verificar');
    expect(estadoPunto(1, INTEGRA)).toBe('integro');
    const rota: IntegridadCadena = { integra: false, eventos: 3, primeraRuptura: 2, hashCabeza: null };
    expect(estadoPunto(1, rota)).toBe('integro');
    expect(estadoPunto(2, rota)).toBe('roto');
    expect(estadoPunto(3, rota)).toBe('roto');
  });

  it('presentacionFirma: no aplica, sin firma, sin verificar, verificando y el resultado', () => {
    expect(presentacionFirma(EVENTO_1, {})).toBe('no-aplica');
    expect(presentacionFirma({ ...DECISION, firmado: false }, {})).toBe('sin-firma');
    expect(presentacionFirma(DECISION, null)).toBe('sin-verificar');
    expect(presentacionFirma(DECISION, {})).toBe('verificando');
    expect(presentacionFirma(DECISION, { 3: VALIDA })).toBe('valida');
  });

  describe('historiales colapsables (CA-cadena-custodia-colapsable)', () => {
    const ACTIVIDAD: readonly EventoAuditoriaVista[] = [
      { id: '201', accion: 'verify.publico', actorTipo: 'ciudadano', ocurridoEn: '2026-09-14T16:00:00Z', resultado: 'ok' },
    ];

    it('las dos secciones nacen plegadas y resumen la secuencia máxima y el último registro con el total', async () => {
      const desordenada: readonly EventoCustodiaVista[] = [
        { ...EVENTO_1, secuencia: 3 },
        { ...EVENTO_1, secuencia: 9 },
        { ...EVENTO_1, secuencia: 5 },
      ];
      const { porTestid } = await pintar({ eventos: desordenada, auditoria: ACTIVIDAD, totalAuditoria: 201 });
      expect(porTestid('seccion-cadena')).not.toBeNull();
      expect(porTestid('seccion-actividad')).not.toBeNull();
      expect(porTestid('toggle-cadena')?.getAttribute('aria-expanded')).toBe('false');
      expect(porTestid('toggle-actividad')?.getAttribute('aria-expanded')).toBe('false');
      expect(porTestid('resumen-cadena')?.textContent).toContain('#9');
      expect(porTestid('resumen-actividad')?.textContent).toContain('201 registros');
      expect(porTestid('resumen-actividad')?.textContent).toContain('Consulta de la verificación pública');
    });

    it('cada control emite exclusivamente su salida y refleja su aria-expanded', async () => {
      const { fixture, porTestid } = await pintar({ eventos: EVENTOS, auditoria: ACTIVIDAD, totalAuditoria: 201 });
      const emitidas: string[] = [];
      fixture.componentInstance.abrirCadena.subscribe(() => emitidas.push('cadena'));
      fixture.componentInstance.abrirActividad.subscribe(() => emitidas.push('actividad'));

      porTestid('toggle-cadena')?.click();
      expect(emitidas).toEqual(['cadena']);

      porTestid('toggle-actividad')?.click();
      expect(emitidas).toEqual(['cadena', 'actividad']);

      fixture.componentRef.setInput('cadenaExpandida', true);
      fixture.detectChanges();
      expect(porTestid('toggle-cadena')?.getAttribute('aria-expanded')).toBe('true');
      expect(porTestid('toggle-actividad')?.getAttribute('aria-expanded')).toBe('false');
      fixture.componentRef.setInput('actividadExpandida', true);
      fixture.detectChanges();
      expect(porTestid('toggle-actividad')?.getAttribute('aria-expanded')).toBe('true');
    });

    it('sin datos no inventa resumen: mensajes vacíos y ningún contador positivo', async () => {
      const { porTestid, raiz } = await pintar({ eventos: [], auditoria: [], totalAuditoria: 0 });
      expect(porTestid('resumen-cadena')?.textContent).toContain('no tiene eventos visibles');
      expect(porTestid('resumen-actividad')?.textContent).toContain('Sin actividad operativa registrada.');
      expect(raiz.textContent).not.toContain('registros');
    });

    it('la actividad se marca con un punto circular de 8 px, no con un cuadrado', async () => {
      const { porTestid } = await pintar({ eventos: EVENTOS, auditoria: ACTIVIDAD, totalAuditoria: 201 });
      const punto = porTestid('resumen-actividad')?.querySelector<HTMLElement>('.punto-operativo');
      expect(punto).not.toBeNull();
      expect(punto?.getAttribute('aria-hidden')).toBe('true');
      const estilo = getComputedStyle(punto as HTMLElement);
      expect(estilo.borderRadius).toBe('50%');
      expect(estilo.width).toBe('8px');
      expect(punto?.classList.contains('cuadro')).toBe(false);
    });
  });
});
