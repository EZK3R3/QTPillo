import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { scoreCardSintetica } from '../../../compartido/ui/score-card.fixtures';
import { tarjetasAfirmacion } from './afirmaciones.logica';
import { AlertasChipsComponent } from './alertas-chips.component';
import { CabeceraExpedienteComponent } from './cabecera-expediente.component';
import { ContextoHechoComponent } from './contexto-hecho.component';
import { CATALOGO, CONTEXTO, HECHOS, ORIGINAL, PICO_PLACA, RELATO_HOSTIL, RELATO_SIMPLE, SCORE, TRAZA, expedienteCompleto, motorPicoPlaca, propuesta } from './expediente.fixtures';
import { FichaInfraccionComponent } from './ficha-infraccion.component';
import { GuiaEstadoComponent } from './guia-estado.component';
import { GuiaEstadosDialogoComponent } from './guia-estados-dialogo.component';
import { fichasInfraccion } from './infraccion.logica';
import { MetadatosCapturaComponent } from './metadatos-captura.component';
import { PanelAfirmacionesComponent } from './panel-afirmaciones.component';
import { PicoPlacaExplicadoComponent } from './pico-placa-explicado.component';
import { explicarPicoPlaca } from './picoplaca.logica';
import { ResumenCasoComponent } from './resumen-caso.component';
import { alertasChips, alertasPrimerVistazo, resumenCaso } from './resumen.logica';
import { TarjetaAfirmacionComponent } from './tarjeta-afirmacion.component';
import { TrazabilidadAnalisisComponent } from './trazabilidad-analisis.component';
import { VehiculoObjetivoComponent } from './vehiculo-objetivo.component';
import { compararTipos } from './vehiculo.logica';

/**
 * T14 — cada sección del expediente con datos sintéticos, incluidos sus estados vacíos y «no disponible».
 */

async function pintar<T>(componente: Type<T>, entradas: Record<string, unknown>, proveedores: unknown[] = []) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), ...(proveedores as never[])] });
  const fixture = TestBed.createComponent(componente);
  for (const [k, v] of Object.entries(entradas)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  await fixture.whenStable();
  const raiz = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    raiz,
    porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`),
    todos: (id: string) => [...raiz.querySelectorAll<HTMLElement>(`[data-testid="${id}"]`)],
    refrescar: async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    },
  };
}

describe('CabeceraExpedienteComponent', () => {
  it('una línea: número con copiar, estado, verificación como ícono, datos con ícono y nombre «rótulo: valor», y el control de la vista', async () => {
    const d = expedienteCompleto();
    const { raiz, porTestid } = await pintar(CabeceraExpedienteComponent, { reporte: d.reporte, version: 1 });
    expect(porTestid('cabecera-numero')?.textContent).toBe('QTP-2026-000342');
    expect(porTestid('btn-copiar-expediente-cabecera')).not.toBeNull();
    const enlace = porTestid('lnk-verificar-cabecera');
    expect(enlace?.getAttribute('href')).toBe('/backoffice/verificar/QTP-2026-000342');
    expect(enlace?.getAttribute('aria-label')).toBe('Ver verificación pública de este expediente');
    expect(enlace?.querySelector('ng-icon')?.getAttribute('aria-hidden')).toBe('true');
    const tooltip = raiz.querySelector<HTMLElement>(`#${enlace?.getAttribute('aria-describedby') ?? ''}`);
    expect(tooltip?.getAttribute('role')).toBe('tooltip');
    expect(tooltip?.textContent).toBe('Ver verificación pública de este expediente');
    expect(raiz.querySelector('a[href="/backoffice"]')).toBeNull();
    expect(porTestid('estado-chip')?.textContent).toContain('En revisión');
    expect(porTestid('cabecera-origen')?.querySelector('[aria-label]')?.getAttribute('aria-label')).toBe('Origen de la captura: Cámara en vivo');
    expect(porTestid('cabecera-origen')?.dataset['demo']).toBeUndefined();
    // Títulos obvios fuera de la vista; el nombre accesible los conserva.
    expect(porTestid('dato-ciudad')?.getAttribute('aria-label')).toBe('Ciudad: Medellín');
    expect(porTestid('dato-tipo-declarado')?.getAttribute('aria-label')).toBe('Tipo declarado: Automóvil');
    expect(raiz.textContent).not.toContain('Margen de precisión');
    expect(raiz.textContent).not.toContain('Recibido por el sistema  ');
    const recibido = porTestid('dato-recibido');
    expect(recibido?.getAttribute('aria-label')).toMatch(/^Recibido: /);
    const globo = raiz.querySelector<HTMLElement>(`#${recibido?.getAttribute('aria-describedby') ?? ''}`);
    expect(globo?.textContent).toContain('Recibido por el sistema:');
    expect(globo?.textContent).toContain('Fecha indicada por el dispositivo:');
    expect(globo?.textContent).toContain('Difiere de la recepción en 3 min');
    // Desfase normal: sin chip.
    expect(porTestid('chip-desfase')).toBeNull();
    // Simplificada: ni versión ni autor.
    expect(porTestid('cabecera-version')).toBeNull();
    expect(porTestid('dato-autor')).toBeNull();
    expect(porTestid('control-vista')?.getAttribute('role')).toBe('radiogroup');
    expect(porTestid('opcion-vista-simplificada')?.getAttribute('aria-checked')).toBe('true');
  });

  it('Detallada: versión del análisis y autor «ciudadano»; elegir otra vista avisa al anfitrión', async () => {
    const d = expedienteCompleto();
    const { fixture, porTestid } = await pintar(CabeceraExpedienteComponent, { reporte: d.reporte, version: 1, modo: 'detallada' });
    expect(porTestid('cabecera-version')?.textContent).toContain('Análisis actual · versión 1');
    expect(porTestid('dato-autor')?.getAttribute('aria-label')).toBe('Autor: ciudadano');
    const cambios: string[] = [];
    fixture.componentInstance.modoCambio.subscribe((m) => cambios.push(m));
    porTestid('opcion-vista-simplificada')?.click();
    expect(cambios).toEqual(['simplificada']);
  });

  it('galería de demostración: insignia de modo demo, «Caso de demostración» sin el fixture, chip de desfase y alerta si la vía no cuadra con el origen', async () => {
    const d = expedienteCompleto();
    const { raiz, porTestid } = await pintar(CabeceraExpedienteComponent, {
      reporte: { ...d.reporte, origenCaptura: 'galeria', capturadoEn: '2026-09-13T10:00:00Z', metadatos: { ...d.reporte.metadatos, escenario_demo: 'mde_festivo' } },
    });
    expect(porTestid('cabecera-origen')?.dataset['demo']).toBe('true');
    expect(porTestid('chip-desfase')?.dataset['tono']).toBe('aviso');
    expect(porTestid('chip-desfase')?.textContent).toContain('Desfase de 1 día 4 h');
    expect(porTestid('chip-desfase')?.textContent).toContain('Difiere de la recepción en 1 día 4 h (más de 5 min)');
    expect(porTestid('cabecera-demo')?.textContent).toContain('Caso de demostración');
    expect(raiz.textContent).not.toContain('mde_festivo');
    expect(raiz.querySelector('[role="alert"]')?.textContent).toContain('no corresponde al origen');
  });

  it('una fecha del dispositivo posterior a la recepción es alarma en la cabecera', async () => {
    const d = expedienteCompleto();
    const { porTestid } = await pintar(CabeceraExpedienteComponent, { reporte: { ...d.reporte, capturadoEn: '2026-09-14T15:00:00Z' } });
    expect(porTestid('chip-desfase')?.dataset['tono']).toBe('alarma');
    expect(porTestid('chip-desfase')?.textContent).toContain('Fecha posterior a la recepción');
  });
});

describe('ResumenCasoComponent', () => {
  it('cuatro tarjetas con tono, sin «Ver detalle», sin botones de navegación y sin repetir las alertas', async () => {
    const { raiz, todos, porTestid } = await pintar(ResumenCasoComponent, { tarjetas: resumenCaso(expedienteCompleto(), {}) });
    expect(todos('resumen-que').length + todos('resumen-vehiculo').length + todos('resumen-respaldo').length + todos('resumen-accion').length).toBe(4);
    expect(raiz.textContent).not.toContain('Ver detalle');
    expect(raiz.querySelectorAll('button')).toHaveLength(0);
    expect(porTestid('bloque-alertas-expediente')).toBeNull();
  });

  it('la síntesis remite al fundamento y con decisión final se conserva «Qué se decidió»', async () => {
    const { porTestid } = await pintar(ResumenCasoComponent, { tarjetas: resumenCaso(expedienteCompleto(), {}) });
    const que = porTestid('resumen-que');
    expect(que?.textContent).toContain('Qué propone el análisis');
    expect(que?.textContent).not.toContain('Qué se denuncia');
    expect(que?.textContent).toContain('Ver fundamento completo en Infracción propuesta');

    TestBed.resetTestingModule();
    const decision = { id: 'd1', categoria: null, motivo: 'm', creadoEn: '2026-09-14T16:00:00Z', via: 'api' };
    const aprobado = expedienteCompleto({
      reporte: { ...expedienteCompleto().reporte, estado: 'aprobado' },
      decisiones: [{ ...decision, accion: 'aprobar', codigo: 'C.02', literal: 'a' }],
    });
    const decidido = await pintar(ResumenCasoComponent, { tarjetas: resumenCaso(aprobado, {}) });
    expect(decidido.porTestid('resumen-que')?.textContent).toContain('Qué se decidió');
    expect(decidido.porTestid('resumen-que')?.textContent).not.toContain('Qué propone el análisis');
  });
});

describe('GuiaEstadoComponent', () => {
  it('en revisión: qué hacer, qué NO hacer, siguiente paso, decisiones posibles y hitos registrados o pendientes', async () => {
    const { porTestid, fixture, raiz } = await pintar(GuiaEstadoComponent, { estado: 'en_revision', accionesPresentes: ['score_calculado'] });
    expect(porTestid('guia-que-hacer')?.textContent).toContain('Confirmar código y literal uno mismo');
    expect(porTestid('guia-que-no-hacer')?.textContent).toContain('Aprobar solo por el resultado de la IA');
    expect(porTestid('guia-siguiente-paso')?.textContent).toContain('Una decisión humana');
    expect(porTestid('guia-acciones')?.textContent).toContain('Decisiones posibles en este estado');
    expect(porTestid('guia-acciones')?.textContent).toContain('Son decisiones que pueden corresponder a este estado');
    expect(porTestid('guia-acciones')?.textContent).toContain('Marcar duplicado');
    expect(raiz.textContent).not.toContain('Acciones permitidas');
    expect(raiz.textContent).not.toContain('Lo produce');
    expect(raiz.textContent).not.toContain('Eventos esperados');
    const eventos = [...(porTestid('guia-eventos')?.querySelectorAll<HTMLElement>('.evento') ?? [])];
    expect(eventos.map((e) => e.dataset['presente'])).toEqual(['true', 'false', 'false', 'false']);
    expect(porTestid('guia-eventos')?.textContent).toContain('Registrado');
    expect(porTestid('guia-eventos')?.textContent).toContain('Todavía no registrado');
    expect(porTestid('guia-eventos')?.textContent).toContain('contacta con administración');
    const pendiente = eventos.find((e) => e.dataset['presente'] === 'false');
    expect(pendiente?.getAttribute('aria-label') ?? '').not.toMatch(/error|falla|alarma/i);
    // Lectura progresiva: el significado vive fuera del colapsable; la secuencia de decisión, dentro.
    expect(porTestid('guia-antes-decidir')?.textContent).toContain('Antes de decidir');
    expect(porTestid('guia-que-hacer')?.querySelectorAll('li')).toHaveLength(3);
    expect(porTestid('guia-detalle-demanda')?.textContent).toContain('Se actualizó por');
    expect(raiz.querySelectorAll('[data-testid="btn-guia-completa"]')).toHaveLength(1);
    const abrir = vi.fn();
    fixture.componentInstance.abrirGuia.subscribe(abrir);
    porTestid('btn-guia-completa')?.click();
    expect(abrir).toHaveBeenCalled();
  });

  it('es el contenido del apartado: sin pliegue propio ni almacenamiento; significado visible; un estado fuera del enum no pinta nada', async () => {
    const escrituras = vi.spyOn(Storage.prototype, 'setItem');
    const { porTestid, raiz } = await pintar(GuiaEstadoComponent, { estado: 'aprobado' });
    expect(porTestid('btn-guia-estado')).toBeNull();
    expect(raiz.querySelector('[aria-expanded]')).toBeNull();
    const significado = raiz.querySelector('.significado');
    expect(significado?.textContent).toContain('Aprobado:');
    expect(porTestid('guia-acciones')?.textContent).toContain('Ninguna');
    expect(escrituras).not.toHaveBeenCalled();
    escrituras.mockRestore();
    TestBed.resetTestingModule();
    const rara = await pintar(GuiaEstadoComponent, { estado: 'zz' });
    expect(rara.porTestid('btn-guia-completa')).toBeNull();
  });
});

describe('AlertasChipsComponent', () => {
  it('un chip por señal con texto corto y referencia; el detalle desplegable trae causa y acción completas sin recortar', async () => {
    const d = expedienteCompleto();
    const error = 'No pudimos descargar la imagen protegida. Recarga el expediente (EXP-IMG).';
    const alertas = alertasChips(
      alertasPrimerVistazo({ ...d, reporte: { ...d.reporte, capturadoEn: '2026-09-06T03:00:00Z' } }, { 7: { estado: 'invalida', kid: null, huella: null, motor: null } }, [
        { orden: 1, redactadaUrl: null, cargando: false, error },
      ]),
    );
    const { fixture, raiz, porTestid, todos, refrescar } = await pintar(AlertasChipsComponent, { alertas });
    const chips = todos('alerta-chip');
    expect(chips.map((c) => c.dataset['senal'])).toEqual(alertas.map((a) => a.categoria));
    expect(chips.map((c) => c.dataset['senal']).slice(0, 2)).toEqual(['evidencia-inaccesible', 'firma-alarma']);
    expect(chips.map((c) => c.dataset['senal'])).not.toContain('desfase');
    expect(chips[0]?.dataset['requiere']).toBe('true');
    expect(chips[0]?.querySelector('button')?.textContent).toContain('Imagen no disponible');
    expect(porTestid('alerta-referencia')?.textContent).toBe('Evidencia 1');
    expect(raiz.textContent).not.toContain('Difiere de la recepción');
    // Plegado, el detalle no trae contenido (ni botones repetidos).
    expect(porTestid('btn-alerta-ir-analisis')).toBeNull();

    const boton = chips[1]?.querySelector('button') as HTMLButtonElement;
    const detalle = raiz.querySelector<HTMLElement>(`#${boton.getAttribute('aria-controls') ?? ''}`);
    expect(detalle?.hidden).toBe(true);
    boton.click();
    await refrescar();
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    expect(detalle?.hidden).toBe(false);
    expect(detalle?.querySelector('.causa')?.textContent).toBe(alertas[1]?.causa);
    expect(detalle?.querySelector('.accion')?.textContent).toBe(alertas[1]?.accion);
    expect(detalle?.querySelector('[data-testid="alerta-prefijo"]')?.textContent).toBe('Requiere atención');

    const destinos: string[] = [];
    fixture.componentInstance.irAGrupo.subscribe((g) => destinos.push(g));
    porTestid('btn-alerta-ir-analisis')?.click();
    expect(destinos).toEqual(['analisis']);

    // El primer chip lleva el detalle verbatim de la fuente.
    (chips[0]?.querySelector('button') as HTMLButtonElement).click();
    await refrescar();
    expect(porTestid('alerta-detalle')?.textContent).toBe(error);
  });

  it('sin alertas no pinta nada', async () => {
    const { fixture, todos } = await pintar(AlertasChipsComponent, { alertas: [] });
    expect(todos('alerta-chip')).toHaveLength(0);
    expect((fixture.nativeElement as HTMLElement).hidden).toBe(true);
  });
});

describe('TarjetaAfirmacionComponent y PanelAfirmacionesComponent', () => {
  const vehiculo = { id: 'v1', evidenciaId: ORIGINAL, esObjetivo: true, bbox: null, tipoVehiculo: 'carro', placa: 'qxt127', placaLegible: true, placaConfianza: 0.93, intentoEstado: 'obtenida' as const };
  const conTodo = () => expedienteCompleto({ vehiculos: [vehiculo], score: { id: SCORE, card: scoreCardSintetica([ORIGINAL], [62]) } });

  it('panel: una tarjeta por afirmación, infracción a todo el ancho y «Detalle» hacia su apartado', async () => {
    const tarjetas = tarjetasAfirmacion(conTodo(), {}, null);
    const { fixture, todos, porTestid } = await pintar(PanelAfirmacionesComponent, { tarjetas });
    expect(todos('afirmacion').map((a) => a.dataset['tipo'])).toEqual(['infraccion', 'vehiculo', 'evaluacion', 'hechos', 'cadena']);
    expect(todos('afirmacion')[0]?.classList.contains('ancha')).toBe(true);
    const grupos: string[] = [];
    fixture.componentInstance.verDetalle.subscribe((g) => grupos.push(g));
    porTestid('btn-ver-detalle-cadena')?.click();
    porTestid('btn-ver-detalle-hechos')?.click();
    expect(grupos).toEqual(['analisis', 'vehiculo']);
    expect(porTestid('btn-ver-detalle-infraccion')?.getAttribute('aria-label')).toBe('Ver detalle: Infracción propuesta');
  });

  it('tarjetas: infracción con fuente y confianza, placa en claro, medidor con umbrales del card, hechos rotulados y cadena íntegra', async () => {
    const tarjetas = tarjetasAfirmacion(conTodo(), {}, null);
    const { porTestid, todos, raiz } = await pintar(PanelAfirmacionesComponent, { tarjetas });
    const infraccion = todos('afirmacion')[0] as HTMLElement;
    expect(infraccion.textContent).toContain('C.14');
    expect(infraccion.textContent).toContain('Regla consultada');
    expect(infraccion.querySelector('[data-testid="afirmacion-confianza"]')?.textContent).toContain('Confianza estimada');
    expect(infraccion.querySelector('[data-testid="afirmacion-confianza"]')?.textContent).toContain('1,00');
    expect([...infraccion.querySelectorAll('[data-testid="afirmacion-marca"]')].map((m) => m.textContent)).toEqual(['Regla sin cotejar', '1 código propuesto más']);
    expect(infraccion.dataset['tono']).toBe('aviso');
    const placa = raiz.querySelector('[data-tipo="vehiculo"] [data-clave="placa"]');
    expect(placa?.textContent).toContain('QXT127');
    expect(placa?.textContent).toContain('Placa:');
    const medidor = porTestid('medidor-score');
    expect(medidor?.getAttribute('aria-valuenow')).toBe('62');
    expect(medidor?.getAttribute('aria-valuetext')).toBe('62 de 100: Revisión media');
    expect(medidor?.querySelectorAll('path.tramo')).toHaveLength(3);
    const hecho = raiz.querySelector('[data-tipo="hechos"] [data-clave="hecho:vehiculo.posicion"]');
    expect(hecho?.textContent).toContain('Posición del vehículo');
    expect(hecho?.textContent).toContain('sobre el andén');
    expect(porTestid('afirmacion-cadena')?.dataset['integra']).toBe('true');
    expect(raiz.querySelector('[data-tipo="cadena"]')?.textContent).toContain('Íntegra');
  });

  it('sin dato la tarjeta no desaparece: «Sin propuesta» y por qué', async () => {
    const tarjetas = tarjetasAfirmacion(expedienteCompleto({ propuestas: [], hechos: { datos: [], disponible: true } }), {}, null);
    const { todos, raiz } = await pintar(PanelAfirmacionesComponent, { tarjetas });
    expect(todos('afirmacion')).toHaveLength(5);
    const vacias = [...raiz.querySelectorAll<HTMLElement>('[data-testid="afirmacion"][data-vacia="true"]')].map((a) => a.dataset['tipo']);
    expect(vacias).toEqual(['infraccion', 'evaluacion', 'hechos']);
    for (const v of raiz.querySelectorAll('[data-testid="afirmacion-vacia"]')) expect(v.textContent).toContain('Sin propuesta');
  });

  it('pico y placa en una línea', async () => {
    const pp = explicarPicoPlaca(motorPicoPlaca().motor, PICO_PLACA, '2026-09-15T13:42:07Z');
    const tarjeta = tarjetasAfirmacion(expedienteCompleto(), {}, pp).find((x) => x.tipo === 'picoplaca');
    const { raiz } = await pintar(TarjetaAfirmacionComponent, { tarjeta });
    expect(raiz.textContent).toContain('Dígito 7 · Mar 15');
    expect(raiz.querySelector('[data-testid="afirmacion-marca"]')?.textContent).toBe('Regla sin cotejar');
  });
});

describe('GuiaEstadosDialogoComponent', () => {
  it('cuatro pestañas; resalta el estado del expediente; busca sin tildes; «qué no hacer nunca»', async () => {
    const cerrar = vi.fn();
    const { porTestid, todos, refrescar, raiz } = await pintar(GuiaEstadosDialogoComponent, {}, [
      { provide: DIALOG_DATA, useValue: { pestana: 'estados', estado: 'en_revision' } },
      { provide: DialogRef, useValue: { close: cerrar } },
    ]);
    expect(raiz.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expect(porTestid('tab-guia-analisis')?.textContent?.trim()).toBe('Qué pasó con el análisis');
    expect(porTestid('tab-guia-eventos')?.textContent?.trim()).toBe('Historial de custodia');
    expect(porTestid('guia-fila-en_revision')?.dataset['actual']).toBe('true');
    expect(porTestid('guia-fila-en_revision')?.textContent).toContain('Qué está pasando');
    expect(porTestid('guia-fila-en_revision')?.textContent).toContain('Se actualizó por');
    expect(porTestid('guia-fila-en_revision')?.textContent).toContain('Decisiones posibles en este estado');
    expect(porTestid('guia-fila-en_revision')?.textContent).toContain('Posibles estados siguientes: Aprobado, Rechazado, Devuelto a análisis, Duplicado');

    const buscar = porTestid('input-buscar-guia') as HTMLInputElement;
    buscar.value = 'retencion';
    buscar.dispatchEvent(new Event('input'));
    await refrescar();
    expect(todos('guia-fila-purgado')).toHaveLength(1);
    expect(todos('guia-fila-en_revision')).toHaveLength(0);

    porTestid('tab-guia-eventos')?.click();
    await refrescar();
    expect(porTestid('guia-fila-retencion_solicitada')).not.toBeNull();
    buscar.value = 'quien decidio';
    buscar.dispatchEvent(new Event('input'));
    await refrescar();
    expect(porTestid('guia-fila-decision_registrada')?.textContent).toContain('Qué ocurrió');
    expect(porTestid('guia-fila-decision_registrada')?.textContent).toContain('Qué comprobar');
    expect(porTestid('guia-fila-decision_registrada')?.textContent).toContain('Cuándo pedir ayuda');
    expect(raiz.textContent).not.toContain('Ed25519');

    buscar.value = '';
    buscar.dispatchEvent(new Event('input'));
    porTestid('tab-guia-nunca')?.click();
    await refrescar();
    expect(raiz.textContent).toContain('Ningún score aprueba');
    porTestid('tab-guia-analisis')?.click();
    await refrescar();
    expect(porTestid('guia-fila-incompleto')?.textContent).toContain('comprobación necesaria');
    expect(porTestid('guia-fila-completado')?.textContent).toContain('Terminado');
    porTestid('btn-cerrar-guia')?.click();
    expect(cerrar).toHaveBeenCalled();
  });
});

describe('FichaInfraccionComponent', () => {
  const [c14, c02] = fichasInfraccion([propuesta(), motorPicoPlaca()], CATALOGO, HECHOS);
  const c02Base = c02 as NonNullable<typeof c02>;

  it('ficha oficial: código, literal, descripción, artículo, multa, pendiente de verificación, propuestas y hechos', async () => {
    const { raiz, porTestid, todos } = await pintar(FichaInfraccionComponent, { ficha: c02 });
    expect(raiz.textContent).toContain('C.02');
    expect(raiz.textContent).toContain('literal a');
    expect(raiz.textContent).toContain('Propuesta · no es una decisión');
    expect(raiz.textContent).toContain('Estacionar un vehículo en sitios prohibidos');
    expect(raiz.textContent).toContain('Sobre andenes o zonas verdes');
    expect(raiz.textContent).toContain('Ley 769/2002 art. 131 lit. C.2');
    expect(porTestid('ficha-multa')?.textContent).toContain('Multa estimada');
    expect(porTestid('ficha-multa')?.textContent).toContain('15 salarios mínimos diarios (SMLDV)');
    expect(porTestid('ficha-pendiente-verificacion')).toBeNull();
    expect(raiz.textContent).toContain('aún no está cotejado');
    expect(todos('propuesta')).toHaveLength(1);
    expect(todos('propuesta')[0]?.querySelectorAll('ul.guardrails li')).toHaveLength(4);
    expect(porTestid('ficha-hechos')?.textContent).toContain('Posición del vehículo: sobre el andén');
  });

  it('código fuera del catálogo cargado y aviso de regla sin cotejar para C.14', async () => {
    const { raiz } = await pintar(FichaInfraccionComponent, { ficha: c14, sinCotejar: true });
    expect(raiz.textContent).toContain('no está en el catálogo oficial cargado');
    expect(raiz.textContent).toContain('Regla sin cotejar');
  });

  it('clasificación humana: ficha «confirmada», sin «¿Por qué se propone?»', async () => {
    const [confirmada] = fichasInfraccion([propuesta({ id: 'h', fuente: 'humano', confianza: 1 })], CATALOGO, []);
    const { porTestid, raiz } = await pintar(FichaInfraccionComponent, { ficha: confirmada });
    expect(porTestid('ficha-confirmada')?.textContent).toContain('Confirmada por validación humana');
    expect(raiz.textContent).not.toContain('¿Por qué se propone?');
    expect(raiz.textContent).toContain('Clasificación confirmada por validación humana: C.02 literal a');
  });

  it('multa sin valor verificado: «valor pendiente de cotejo»', async () => {
    const base = c02 as NonNullable<typeof c02>;
    const catalogo = { ...(base.catalogo as NonNullable<typeof base.catalogo>), valor: null };
    const { porTestid } = await pintar(FichaInfraccionComponent, { ficha: { ...base, catalogo } });
    expect(porTestid('ficha-pendiente-verificacion')?.textContent).toContain('valor pendiente de cotejo');
  });

  it('fuente normativa: corta sin identificadores y completa a demanda', async () => {
    const larga = 'Resolución 3027 de 2010, Ministerio de Transporte | SUIN: x · SISJUR: y https://ejemplo.test/norma';
    const catalogo = { ...(c02Base.catalogo as NonNullable<typeof c02Base.catalogo>), fuenteNormativa: larga };
    const { porTestid } = await pintar(FichaInfraccionComponent, { ficha: { ...c02Base, catalogo } });
    const corta = porTestid('ficha-fuente-corta');
    expect(corta?.textContent).toBe('Resolución 3027 de 2010, Ministerio de Transporte');
    expect(corta?.textContent).not.toContain('SUIN');
    expect(corta?.textContent).not.toContain('https');
    const detalle = porTestid('ficha-fuente-detalle') as HTMLDetailsElement | null;
    expect(detalle).not.toBeNull();
    expect(detalle?.open).toBe(false);
    expect(detalle?.querySelector('summary')?.textContent).toBe('Ver referencia completa');
    expect(detalle?.querySelector('p')?.textContent).toBe(larga);
  });

  it('fuente simple sin control de detalle, forma no derivable sin mutilar y sin referencia «—»', async () => {
    const simple = await pintar(FichaInfraccionComponent, { ficha: c02Base });
    expect(simple.porTestid('ficha-fuente-corta')?.textContent).toBe('Res. 3027/2010');
    expect(simple.porTestid('ficha-fuente-detalle')).toBeNull();

    TestBed.resetTestingModule();
    const corta = { ...(c02Base.catalogo as NonNullable<typeof c02Base.catalogo>), fuenteNormativa: 'X' };
    const noDerivable = await pintar(FichaInfraccionComponent, { ficha: { ...c02Base, catalogo: corta } });
    expect(noDerivable.porTestid('ficha-fuente-corta')?.textContent).toBe('X');
    expect(noDerivable.porTestid('ficha-fuente-detalle')).toBeNull();

    TestBed.resetTestingModule();
    const nula = { ...(c02Base.catalogo as NonNullable<typeof c02Base.catalogo>), fuenteNormativa: null };
    const sinFuente = await pintar(FichaInfraccionComponent, { ficha: { ...c02Base, catalogo: nula } });
    const ddFuente = [...sinFuente.raiz.querySelectorAll('.datos div')]
      .find((d) => d.querySelector('dt')?.textContent === 'Fuente normativa')
      ?.querySelector('dd');
    expect(sinFuente.porTestid('ficha-fuente-corta')).toBeNull();
    expect(ddFuente?.textContent?.trim()).toBe('—');
  });

  it('multa en dos niveles: principal SMLDV y equivalente en pesos', async () => {
    const { porTestid } = await pintar(FichaInfraccionComponent, { ficha: c02Base });
    expect(porTestid('ficha-multa')?.textContent).toContain('Multa estimada');
    expect(porTestid('ficha-multa-principal')?.textContent).toBe('15 salarios mínimos diarios (SMLDV)');
    const equivalente = porTestid('ficha-multa-equivalente');
    expect(equivalente?.textContent).toContain('Equivalente:');
    expect(equivalente?.textContent).toContain('875');
  });

  it('sin equivalente solo queda el principal y sin multa «—»', async () => {
    const catalogoSinCop = {
      ...(c02Base.catalogo as NonNullable<typeof c02Base.catalogo>),
      valor: { ...(c02Base.catalogo as NonNullable<typeof c02Base.catalogo>).valor!, cop: null },
    };
    const sinCop = await pintar(FichaInfraccionComponent, { ficha: { ...c02Base, catalogo: catalogoSinCop } });
    expect(sinCop.porTestid('ficha-multa-equivalente')).toBeNull();
    expect(sinCop.porTestid('ficha-multa-principal')?.textContent).toBe('15 salarios mínimos diarios (SMLDV)');

    TestBed.resetTestingModule();
    const catalogoSinMulta = { ...(c02Base.catalogo as NonNullable<typeof c02Base.catalogo>), cuantiaSmldv: null };
    const sinMulta = await pintar(FichaInfraccionComponent, { ficha: { ...c02Base, catalogo: catalogoSinMulta } });
    expect(sinMulta.porTestid('ficha-multa-principal')).toBeNull();
    expect(sinMulta.porTestid('ficha-multa')?.textContent?.trim().endsWith('—')).toBe(true);
  });

  it('«¿Por qué se propone?» sin línea agregada con una sola propuesta', async () => {
    const { porTestid, raiz } = await pintar(FichaInfraccionComponent, { ficha: c02Base });
    expect(raiz.textContent).toContain('¿Por qué se propone?');
    expect(porTestid('ficha-propuestas-resumen')).toBeNull();
    expect(raiz.textContent).not.toContain('Propuestas automáticas');
    expect(raiz.textContent).not.toContain('mayor confianza');
  });

  it('con varias propuestas: una sola línea cantidad+fuentes, sin confianza máxima', async () => {
    const [multi] = fichasInfraccion([propuesta(), propuesta({ id: 'p-vlm', fuente: 'vlm', confianza: 0.6 })], CATALOGO, HECHOS);
    const { todos, porTestid, raiz } = await pintar(FichaInfraccionComponent, { ficha: multi! });
    expect(todos('ficha-propuestas-resumen')).toHaveLength(1);
    expect(porTestid('ficha-propuestas-resumen')?.textContent).toBe('2 propuestas: Análisis visual adicional, Análisis de imagen');
    expect(raiz.textContent).not.toContain('mayor confianza');
    expect(todos('propuesta')).toHaveLength(2);
  });

  it('frase llana, confianza rotulada una sola vez y número solo en la cifra', async () => {
    const { porTestid, todos } = await pintar(FichaInfraccionComponent, { ficha: c02Base });
    const tarjeta = porTestid('propuesta') as HTMLElement;
    const frase = tarjeta.querySelector('.frase')?.textContent ?? '';
    expect(frase).toContain('Propone esta infracción. Confirma o corrige.');
    expect(frase).not.toContain('0,84');
    expect(frase).not.toContain('C.02');
    expect(frase).not.toContain('literal a');
    expect(porTestid('propuesta-confianza-etiqueta')?.textContent).toBe('Confianza estimada');
    expect(todos('propuesta-confianza')).toHaveLength(1);
    expect(porTestid('propuesta-confianza')?.textContent).toBe('0,84');
    const texto = tarjeta.textContent ?? '';
    expect(texto.split('0,84').length - 1).toBe(1);
  });

  it('no clasificar conserva la confianza y la invitación manual', async () => {
    const [sinCodigo] = fichasInfraccion([propuesta({ id: 'p-nada', fuente: 'vlm', codigo: null, literal: null, confianza: 0.5 })], CATALOGO, HECHOS);
    const { porTestid } = await pintar(FichaInfraccionComponent, { ficha: sinCodigo! });
    expect(porTestid('propuesta')?.textContent).toContain('Propone no clasificar. Clasifica manualmente si corresponde');
    expect(porTestid('propuesta-confianza')?.textContent).toBe('0,50');
  });
});

describe('VehiculoObjetivoComponent', () => {
  const comparacion = compararTipos([
    { fuente: 'declarado', valor: 'moto' },
    { fuente: 'dispositivo', valor: 'car', confianza: 0.88 },
    { fuente: 'neurocnt', valor: 'automovil' },
  ]);

  it('lupa sobre la redactada, cotejo por fuente con discrepancia, hechos de NeuroCNT y placa en claro', async () => {
    const { porTestid } = await pintar(VehiculoObjetivoComponent, {
      objetivo: { evidenciaId: 'e1', bbox: [0.35, 0.45, 0.3, 0.3], fuente: 'dispositivo' },
      url: 'blob:redactada',
      anchoPx: 1280,
      altoPx: 960,
      punto: { x: 0.5, y: 0.6 },
      comparacion,
      hechos: HECHOS,
      vehiculo: { id: 'v', evidenciaId: 'e1', esObjetivo: true, bbox: null, tipoVehiculo: 'carro', placa: 'qxt127', placaLegible: true, placaConfianza: 0.93, intentoEstado: 'obtenida' },
    });
    const lupa = porTestid('lupa-objetivo');
    expect(lupa?.dataset['fuente']).toBe('dispositivo');
    expect(lupa?.querySelector('img')?.getAttribute('src')).toBe('blob:redactada');
    expect(lupa?.querySelector('.punto')).not.toBeNull();
    expect(porTestid('tipo-declarado')?.dataset['coincide']).toBe('false');
    expect(porTestid('tipo-dispositivo')?.dataset['coincide']).toBe('true');
    expect(porTestid('aviso-discrepancia-tipo')).not.toBeNull();
    expect(porTestid('vehiculo-vehiculo-posicion')?.textContent).toContain('sobre el andén');
    expect(porTestid('vehiculo-placa')?.textContent).toContain('QXT127');
  });

  it('sin redactada ni objetivo: estados vacíos honestos', async () => {
    const sinUrl = await pintar(VehiculoObjetivoComponent, {
      objetivo: { evidenciaId: 'e1', bbox: [0.35, 0.45, 0.3, 0.3], fuente: 'tap' },
      comparacion: compararTipos([]),
    });
    expect(sinUrl.porTestid('lupa-vacia')?.textContent).toContain('No se puede ampliar la imagen');
    expect(sinUrl.raiz.textContent).toContain('Ninguna fuente determinó el tipo');
    expect(sinUrl.porTestid('vehiculo-placa')?.textContent).toContain('La placa todavía no se ha leído');
    TestBed.resetTestingModule();
    const sinObjetivo = await pintar(VehiculoObjetivoComponent, { comparacion: compararTipos([]) });
    expect(sinObjetivo.porTestid('lupa-vacia')?.textContent).toContain('No hay un vehículo señalado automáticamente');
  });

  it('estados de placa: utilizable, todavía-no, no-se-pudo, consulta-fallida y legacy no disponible', async () => {
    const base = { comparacion: compararTipos([]) };
    const caso = (vehiculo: Record<string, unknown> | null, consultaFallida = false) =>
      pintar(VehiculoObjetivoComponent, { ...base, vehiculo, consultaFallida });
    const vehiculo = (placa: string | null, legible: boolean, intentoEstado: string, confianza: number | null = null) => ({
      id: 'v', evidenciaId: 'e1', esObjetivo: true, bbox: null, tipoVehiculo: 'carro', placa, placaLegible: legible, placaConfianza: confianza, intentoEstado,
    });

    const utilizable = await caso(vehiculo('qxt127', true, 'obtenida', 0.93));
    expect(utilizable.porTestid('vehiculo-placa')?.textContent).toContain('QXT127');
    expect(utilizable.porTestid('ayuda-placa')?.textContent).toContain('Confianza de lectura estimada: 0,93');
    expect(utilizable.porTestid('vehiculo-placa')?.querySelector('.nota')).toBeNull();
    expect(utilizable.porTestid('vehiculo-placa')?.textContent).not.toContain('sin lectura');
    TestBed.resetTestingModule();
    expect((await caso(vehiculo(null, true, 'no_intentada'))).porTestid('placa-mensaje')?.textContent).toBe('La placa todavía no se ha leído');
    TestBed.resetTestingModule();
    expect((await caso(vehiculo(null, true, 'en_curso'))).porTestid('placa-mensaje')?.textContent).toBe('La placa todavía no se ha leído');
    TestBed.resetTestingModule();
    expect((await caso(vehiculo(null, true, 'sin_resultado'))).porTestid('placa-mensaje')?.textContent).toBe('No se pudo leer la placa');
    TestBed.resetTestingModule();
    expect((await caso(null, true)).porTestid('placa-mensaje')?.textContent).toBe('No pudimos consultar la lectura de placa en este momento');
    TestBed.resetTestingModule();
    const legacy = await caso(vehiculo(null, false, 'sin_resultado'));
    expect(legacy.porTestid('placa-mensaje')?.textContent).toBe('Lectura de placa no disponible');
    expect(legacy.porTestid('vehiculo-placa')?.textContent).not.toContain('ilegible');
  });

  it('las confianzas pasan al indicador y siguen visibles fuente, tipo, cotejo, placa y pie de la lupa', async () => {
    const conConfianza = compararTipos([
      { fuente: 'declarado', valor: 'moto', confianza: 0.81 },
      { fuente: 'dispositivo', valor: 'car', confianza: 0.88 },
      { fuente: 'neurocnt', valor: 'automovil', confianza: 0.95 },
    ]);
    const { porTestid } = await pintar(VehiculoObjetivoComponent, {
      objetivo: { evidenciaId: 'e1', bbox: [0.35, 0.45, 0.3, 0.3], fuente: 'dispositivo' },
      url: 'blob:redactada',
      anchoPx: 1280,
      altoPx: 960,
      comparacion: conConfianza,
      hechos: HECHOS,
      vehiculo: { id: 'v', evidenciaId: 'e1', esObjetivo: true, bbox: null, tipoVehiculo: 'carro', placa: 'qxt127', placaLegible: true, placaConfianza: 0.93, intentoEstado: 'obtenida' },
    });

    expect(porTestid('ayuda-tipo-declarado')?.textContent).toContain('Confianza estimada: 0,81');
    expect(porTestid('ayuda-tipo-dispositivo')?.textContent).toContain('Confianza estimada: 0,88');
    expect(porTestid('ayuda-tipo-neurocnt')?.textContent).toContain('Confianza estimada: 0,95');
    expect(porTestid('ayuda-placa')?.textContent).toContain('Confianza de lectura estimada: 0,93');
    expect(porTestid('ayuda-vehiculo-posicion')?.textContent).toContain('Confianza estimada: 0,91');

    // Ya no se ven números de confianza como texto (clase .nota) en tipos ni placa.
    expect(porTestid('tipo-dispositivo')?.querySelector('.nota')).toBeNull();
    expect(porTestid('vehiculo-placa')?.querySelector('.nota')).toBeNull();

    // Sigue visible la procedencia del hecho y el pie de la lupa.
    expect(porTestid('vehiculo-vehiculo-posicion')?.textContent).toContain('Detectado por el análisis visual');
    expect(porTestid('lupa-objetivo')?.parentElement?.querySelector('figcaption')?.textContent).toContain('Caja que eligió el detector del dispositivo');

    // Fuente, tipo, cotejo y aviso de discrepancia intactos.
    expect(porTestid('tipo-declarado')?.textContent).toContain('Declarado por el ciudadano');
    expect(porTestid('tipo-declarado')?.textContent).toContain('Motocicleta');
    expect(porTestid('tipo-declarado')?.querySelector('.cotejo')?.textContent).toContain('Discrepa');
    expect(porTestid('aviso-discrepancia-tipo')).not.toBeNull();
  });

  it('sin confianza no renderiza ningún indicador', async () => {
    const { raiz, porTestid } = await pintar(VehiculoObjetivoComponent, {
      comparacion: compararTipos([{ fuente: 'declarado', valor: 'moto' }]),
      vehiculo: { id: 'v', evidenciaId: 'e1', esObjetivo: true, bbox: null, tipoVehiculo: 'carro', placa: null, placaLegible: true, placaConfianza: null, intentoEstado: 'no_intentada' },
    });
    expect(raiz.querySelectorAll('qx-ayuda-info')).toHaveLength(0);
    expect(porTestid('placa-mensaje')?.textContent).toBe('La placa todavía no se ha leído');
  });
});

describe('PicoPlacaExplicadoComponent', () => {
  it('frase, semana con el día de la captura y el dígito, y barra horaria', async () => {
    const e = explicarPicoPlaca(motorPicoPlaca().motor, PICO_PLACA, '2026-09-15T13:42:07Z');
    const { porTestid, todos } = await pintar(PicoPlacaExplicadoComponent, { e });
    expect(porTestid('pp-frase')?.textContent).toContain('Placa terminada en 7');
    expect(todos('pp-dia-2')[0]?.dataset['captura']).toBe('true');
    expect(todos('pp-dia-2')[0]?.dataset['restringido']).toBe('true');
    expect(todos('pp-dia-2')[0]?.textContent).toContain('Su dígito');
    expect(todos('pp-dia-6')[0]?.textContent).toContain('Sin restricción');
    expect(porTestid('pp-barra')?.getAttribute('aria-label')).toContain('dentro');
  });
});

describe('ContextoHechoComponent', () => {
  it('filas del contexto, aviso de datos simulados y fuentes', async () => {
    const { porTestid } = await pintar(ContextoHechoComponent, { lectura: { datos: CONTEXTO, disponible: true } });
    expect(porTestid('ctx-simulado')).not.toBeNull();
    expect(porTestid('ctx-via')?.textContent).toContain('vía colectora');
    expect(porTestid('ctx-barrio')?.textContent).toContain('La Candelaria');
    expect(porTestid('ctx-fuentes')?.textContent).toContain('2 de 4 fuentes con datos reales');
  });

  it('sin contexto calculado, «no disponible» y campos faltantes', async () => {
    const vacio = await pintar(ContextoHechoComponent, { lectura: { datos: null, disponible: true } });
    expect(vacio.porTestid('ctx-vacio')).not.toBeNull();
    TestBed.resetTestingModule();
    const sinRol = await pintar(ContextoHechoComponent, { lectura: { datos: null, disponible: false } });
    expect(sinRol.porTestid('ctx-no-disponible')).not.toBeNull();
    TestBed.resetTestingModule();
    const parcial = await pintar(ContextoHechoComponent, { lectura: { datos: { ...CONTEXTO, clima: null, origenDato: 'real' }, disponible: true } });
    expect(parcial.porTestid('ctx-clima')?.dataset['disponible']).toBe('false');
    expect(parcial.porTestid('ctx-clima')?.textContent).toContain('No disponible');
    expect(parcial.porTestid('ctx-simulado')).toBeNull();
  });

  it('relato rotulado: recuadro neutro, hostil inerte, sin etiquetas activas ni enlaces', async () => {
    const { porTestid, raiz } = await pintar(ContextoHechoComponent, {
      lectura: { datos: { ...CONTEXTO, relatoCiudadano: RELATO_HOSTIL }, disponible: true },
    });
    const bloque = porTestid('relato-ciudadano');
    expect(bloque).not.toBeNull();
    expect(bloque?.querySelector('h3')?.textContent).toBe('Relato del ciudadano — no verificado');
    // La procedencia deja de ser línea suelta: es el rótulo del recuadro, sin duplicar la autoría.
    const rotulo = porTestid('relato-rotulo');
    expect(rotulo?.textContent).toBe('Lo que escribió quien reportó');
    const cuadro = rotulo?.closest('.relato-recuadro');
    expect(cuadro).not.toBeNull();
    // La autoría se menciona una sola vez (rótulo del recuadro), sin procedencia duplicada.
    expect((bloque?.textContent ?? '').match(/Lo que escribió quien reportó/g) ?? []).toHaveLength(1);
    const texto = porTestid('relato-texto');
    expect(texto?.parentElement).toBe(cuadro);
    // Peso principal sin semántica de éxito/evidencia: texto plano con la clase del relato.
    expect(texto?.className).toBe('relato-texto');
    expect(texto?.textContent).toBe(RELATO_HOSTIL);
    expect(texto?.querySelectorAll('script, b, a').length).toBe(0);
    expect(raiz.querySelectorAll('[data-testid="relato-texto"] a[href]').length).toBe(0);
    // La advertencia queda fuera del recuadro, como explicación secundaria, después del texto.
    const advertencia = bloque?.querySelector('.advertencia');
    expect(advertencia?.closest('.relato-recuadro')).toBeNull();
    expect(advertencia?.textContent).toBe(
      'El sistema no lo comprobó. No es evidencia ni resultado del análisis y no modifica propuestas, puntaje ni decisión.',
    );
    // Orden DOM visible: rótulo → texto → advertencia.
    expect(((rotulo as Node).compareDocumentPosition(texto as Node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    expect((((texto as Node).compareDocumentPosition(advertencia as Node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)).toBe(true);
    expect(porTestid('relato-sin-dato')).toBeNull();
  });

  it('relato presente: muestra el texto íntegro y separado del contexto calculado', async () => {
    const { porTestid } = await pintar(ContextoHechoComponent, {
      lectura: { datos: { ...CONTEXTO, relatoCiudadano: RELATO_SIMPLE }, disponible: true },
    });
    expect(porTestid('relato-texto')?.textContent).toBe(RELATO_SIMPLE);
    expect(porTestid('ctx-via')).not.toBeNull();
  });

  it('sin relato: solo el copy neutro, sin recuadro ni rótulo ni texto inventado', async () => {
    const { porTestid } = await pintar(ContextoHechoComponent, { lectura: { datos: { ...CONTEXTO, relatoCiudadano: null }, disponible: true } });
    expect(porTestid('relato-sin-dato')?.textContent).toBe('No hay relato disponible para este expediente.');
    expect(porTestid('relato-texto')).toBeNull();
    expect(porTestid('relato-rotulo')).toBeNull();
    expect(porTestid('relato-ciudadano')?.querySelector('.relato-recuadro')).toBeNull();
    expect(porTestid('relato-ciudadano')?.querySelector('h3')?.textContent).toBe('Relato del ciudadano — no verificado');
  });

  it('sin contexto calculado no hay bloque de relato (no se presenta la ausencia como relato)', async () => {
    const sinRol = await pintar(ContextoHechoComponent, { lectura: { datos: null, disponible: false } });
    expect(sinRol.porTestid('relato-ciudadano')).toBeNull();
    expect(sinRol.porTestid('relato-sin-dato')).toBeNull();
  });
});

describe('MetadatosCapturaComponent', () => {
  it('cada dato con su procedencia y el resultado del cotejo de los archivos originales sin exponer las huellas', async () => {
    const d = expedienteCompleto();
    const { todos, porTestid } = await pintar(MetadatosCapturaComponent, { reporte: d.reporte, originales: d.originales });
    const filas = todos('fila-captura');
    expect(filas.find((f) => f.dataset['campo'] === 'ubicacion')?.dataset['procedencia']).toBe('gps_dispositivo');
    expect(filas.find((f) => f.dataset['campo'] === 'ubicacion')?.textContent).toContain('Del dispositivo');
    expect(todos('insignia-procedencia').length).toBeGreaterThan(3);
    expect(porTestid('huella-evidencia')?.dataset['estado']).toBe('coincide');
    expect(porTestid('captura-sin-metadatos')).toBeNull();
  });

  it('sin metadatos declarados lo dice; huella que no coincide se resalta', async () => {
    const d = expedienteCompleto();
    const { porTestid } = await pintar(MetadatosCapturaComponent, {
      reporte: { ...d.reporte, metadatos: null },
      originales: [{ ...(d.originales[0] as NonNullable<(typeof d.originales)[0]>), hashCoincide: false }],
    });
    expect(porTestid('captura-sin-metadatos')).not.toBeNull();
    expect(porTestid('huella-evidencia')?.dataset['estado']).toBe('no_coincide');
  });

  it('las aclaraciones fijas pasan al indicador de información y dejan de verse como nota', async () => {
    const d = expedienteCompleto();
    const { raiz, todos } = await pintar(MetadatosCapturaComponent, { reporte: d.reporte, originales: d.originales });
    const fila = (campo: string) => todos('fila-captura').find((f) => f.dataset['campo'] === campo);
    const ayuda = (campo: string) => fila(campo)?.querySelector<HTMLElement>('qx-ayuda-info')?.textContent ?? '';

    expect(ayuda('capturado_en')).toContain('Hora informada por el dispositivo; comparala con la hora de recepción del sistema');
    expect(ayuda('dispositivo')).toContain('Información comunicada por el navegador; no verifica por sí sola el dispositivo');
    expect(ayuda('imagen')).toContain('Sin credenciales de origen de contenido; su ausencia no prueba manipulación');
    expect(ayuda('ubicacion')).toContain('Margen de precisión de la ubicación: ± 12 m');

    // Ya no ocupan el texto bajo el valor.
    expect(fila('capturado_en')?.querySelector('.nota-fila')).toBeNull();
    expect(fila('dispositivo')?.querySelector('.nota-fila')).toBeNull();
    expect(fila('imagen')?.querySelector('.nota-fila')).toBeNull();
    const notaUbicacion = fila('ubicacion')?.querySelector('.nota-fila')?.textContent ?? '';
    expect(notaUbicacion).not.toContain('Margen de precisión');
    expect(notaUbicacion).toContain('Difiere 4 m');

    // La tabla conserva su disposición.
    expect([...raiz.querySelectorAll('thead th')].map((th) => th.textContent?.trim())).toEqual(['Dato', 'Valor', 'Procedencia']);
    expect(fila('ubicacion')?.dataset['procedencia']).toBe('gps_dispositivo');
  });

  it('las discrepancias y advertencias siguen visibles como texto (nunca pasan a la ayuda)', async () => {
    const d = expedienteCompleto();
    const base = d.originales[0] as NonNullable<(typeof d.originales)[0]>;
    const reporte = { ...d.reporte, metadatos: { ...(d.reporte.metadatos as NonNullable<typeof d.reporte.metadatos>), campos_completados: ['make'] } };
    const originales = [{ ...base, exif: { ...base.exif, make: 'Apple' }, distanciaExifM: 500, c2paPresente: null }];
    const { todos } = await pintar(MetadatosCapturaComponent, { reporte, originales });
    const fila = (campo: string) => todos('fila-captura').find((f) => f.dataset['campo'] === campo);

    expect(fila('ubicacion')?.querySelector('.nota-fila')?.textContent).toContain('más de lo que explica la precisión');
    expect(fila('marca')?.querySelector('.nota-fila')?.textContent).toContain('no coinciden con los declarados');
    expect(fila('completados')?.querySelector('.nota-fila')?.textContent).toContain('los completó y lo declaró');
    expect(fila('marca')?.querySelector('qx-ayuda-info')).toBeNull();
    expect(fila('completados')?.querySelector('qx-ayuda-info')).toBeNull();
  });

  it('cada indicador anuncia su ayuda a lectores de pantalla y es alcanzable con teclado', async () => {
    const d = expedienteCompleto();
    const { raiz, porTestid } = await pintar(MetadatosCapturaComponent, { reporte: d.reporte, originales: d.originales });
    const boton = porTestid('ayuda-dispositivo-info') as HTMLButtonElement;
    expect(boton).not.toBeNull();
    expect(boton.tagName).toBe('BUTTON');
    expect(boton.getAttribute('aria-label')).toContain('Información comunicada por el navegador');

    const id = boton.getAttribute('aria-describedby') ?? '';
    const tooltip = raiz.querySelector<HTMLElement>(`#${id}`);
    expect(tooltip?.getAttribute('role')).toBe('tooltip');
    expect(tooltip?.textContent).toContain('no verifica por sí sola el dispositivo');

    boton.focus();
    expect(document.activeElement).toBe(boton);
  });
});

describe('TrazabilidadAnalisisComponent', () => {
  it('análisis vigente en lenguaje operativo: estado principal, identificación y fecha, barra, detalle y datos simulados', async () => {
    const { porTestid, todos, raiz } = await pintar(TrazabilidadAnalisisComponent, { lectura: { datos: TRAZA, disponible: true } });
    expect(porTestid('traza-corrida')?.dataset['estado']).toBe('completado');
    // Nivel principal: resultado + estado con su etiqueta humana.
    expect(porTestid('traza-corrida')?.textContent).toContain('Análisis actual');
    expect(porTestid('traza-estado')?.textContent).toBe('Terminado');
    // Nivel intermedio (versión/intento) y fecha en el nivel menor: no se oculta ningún valor.
    expect(porTestid('traza-corrida')?.textContent).toContain('Versión 1');
    expect(porTestid('traza-corrida')?.textContent).toContain('intento 1 de 3');
    expect(porTestid('traza-corrida')?.textContent).toContain('datos simulados');
    expect(porTestid('traza-finalizado')?.textContent).not.toBe('');
    expect(porTestid('traza-corrida')?.textContent).toContain('Finalizó');
    expect(raiz.textContent).toContain('El análisis terminó con un resultado');
    expect(porTestid('traza-barra')?.children).toHaveLength(3);
    const etapas = todos('traza-etapa');
    expect(etapas.map((e) => e.dataset['estado'])).toEqual(['ok', 'omitida', 'fallido']);
    expect(etapas[1]?.textContent).toContain('no hubo sospecha previa');
    expect(etapas[2]?.textContent).toContain('No se pudo completar');
    expect(raiz.textContent).not.toContain('fallo_productor');
    expect(porTestid('traza-neurocnt')?.textContent).toContain('Análisis visual adicional');
    expect(porTestid('traza-neurocnt')?.textContent).toContain('No se evaluó uso del casco porque capacidad deshabilitada');
  });

  it('el aviso de fallo conserva presencia propia (sin clase nota) tras el principal; sin finalización no hay línea de fecha', async () => {
    const fallida = {
      ...TRAZA,
      corridas: [{ ...TRAZA.corridas[0], estado: 'fallido' as const, errorCodigo: 'E-123', finalizadoEn: null, origenDato: 'real' as const }],
    };
    const { porTestid } = await pintar(TrazabilidadAnalisisComponent, { lectura: { datos: fallida, disponible: true } });
    const corrida = porTestid('traza-corrida');
    expect(corrida?.dataset['estado']).toBe('fallido');
    const aviso = corrida?.querySelector('.error');
    expect(aviso?.textContent).toContain('El análisis necesita atención. Informá el expediente y el código E-123.');
    // No queda al nivel de la fecha ni con la clase de nota secundaria.
    expect(aviso?.classList.contains('nota')).toBe(false);
    expect(porTestid('traza-finalizado')).toBeNull();
    expect(corrida?.textContent).not.toContain('Finalizó');
    // El aviso precede a la identificación de la corrida (nivel intermedio).
    const identidad = corrida?.querySelector('.identidad');
    expect((((aviso as Node).compareDocumentPosition(identidad as Node)) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });

  it('cada estado se lee con su etiqueta humana en el nivel principal, sin aprobación implícita', async () => {
    const estados = [
      ['pendiente', 'En espera'],
      ['en_proceso', 'En curso'],
      ['completado', 'Terminado'],
      ['incompleto', 'Necesita revisión'],
      ['fallido', 'No se completó'],
      ['cancelado', 'Cancelado'],
    ] as const;
    for (const [estado, etiqueta] of estados) {
      TestBed.resetTestingModule();
      const datos = { ...TRAZA, corridas: [{ ...TRAZA.corridas[0], estado }] };
      const { porTestid } = await pintar(TrazabilidadAnalisisComponent, { lectura: { datos, disponible: true } });
      // El estado es texto legible con su etiqueta humana; no se presenta como aprobación del caso.
      expect(porTestid('traza-estado')?.textContent, estado).toBe(etiqueta);
      expect(porTestid('traza-estado')?.textContent?.toLowerCase(), estado).not.toContain('aprobado');
    }
  });

  it('sin análisis visibles y sin permiso: mensaje neutral', async () => {
    const vacia = await pintar(TrazabilidadAnalisisComponent, { lectura: { datos: { corridas: [], etapas: [], neurocnt: null }, disponible: true } });
    expect(vacia.porTestid('traza-vacia')).not.toBeNull();
    TestBed.resetTestingModule();
    const sin = await pintar(TrazabilidadAnalisisComponent, { lectura: { datos: null, disponible: false } });
    expect(sin.raiz.textContent).toContain('No pudimos consultar la trazabilidad');
    expect(sin.raiz.textContent).not.toContain('para tu rol');
  });
});
