import { computed, signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import fichaEjemplo from '@contratos/examples/ficha_integrada.v1.valido.json';
import type { FichaIntegradaV1 } from '@contratos/generated/ts/ficha_integrada.v1';
import { vi } from 'vitest';

import { rutasPorSuperficie } from '../../../app.routes';
import { SesionService, type RolUsuario } from '../../../compartido/clientes/sesion.service';
import { SinAccesoComponent } from '../../acceso/sin-acceso.component';
import { ExpedienteComponent } from '../expediente.component';
import { tarjetasAfirmacion } from './afirmaciones.logica';
import { expedienteCompleto } from './expediente.fixtures';
import { FICHA_CARGANDO, FICHA_NO_CONFIGURADA, tarjetasRegistro, type EstadoFicha, type TarjetaRegistro } from './ficha-integrada.logica';
import { PanelAfirmacionesComponent } from './panel-afirmaciones.component';
import { RegistrosIntegradosComponent } from './registros-integrados.component';
import { TarjetaRegistroComponent } from './tarjeta-registro.component';

/**
 * DA-96 — tarjetas «Registro RUNT» y «Propietario y SIMIT», el apartado «Registros RUNT y SIMIT» con la ficha completa
 * (encabezados, `dl`, tablas con `caption` y `scope`, regiones desplazables con nombre) y la barrera de la ruta: la
 * ciudadanía no llega al expediente. Datos sintéticos del ejemplo del contrato.
 */

const REPORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ficha = (parcial: Partial<FichaIntegradaV1> = {}): FichaIntegradaV1 => ({ ...structuredClone(fichaEjemplo.value as FichaIntegradaV1), reporte_id: REPORTE, ...parcial });
const CONTEXTO = { codigoInfraccion: 'C.02', recibidoEn: '2026-09-14T15:00:00Z' };
const lista = (f: FichaIntegradaV1 = ficha()): EstadoFicha => ({ estado: 'lista', ficha: f });

async function pintar<T>(componente: Type<T>, entradas: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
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
  };
}

const tarjeta = (estado: EstadoFicha, i: 0 | 1 = 0): TarjetaRegistro => tarjetasRegistro(estado, CONTEXTO)[i];

describe('TarjetaRegistroComponent', () => {
  it('lista: título en h3 con ícono decorativo, «Simulado» accesible, líneas con rótulo visible y nombre completo, tono de borde y sin «Opinar»', async () => {
    const { fixture, raiz, porTestid, todos } = await pintar(TarjetaRegistroComponent, { tarjeta: tarjeta(lista()) });
    expect(raiz.dataset['tipo']).toBe('runt');
    expect(raiz.dataset['tono']).toBe('aviso');
    expect(raiz.querySelector('h3')?.textContent?.trim()).toBe('Registro RUNT');
    expect(raiz.querySelector('h3 ng-icon')?.getAttribute('aria-hidden')).toBe('true');
    const distintivo = porTestid('distintivo-simulado');
    expect(distintivo?.textContent).toBe('Simulado: datos inventados para la demostración');
    expect(distintivo?.querySelector('.qx-visually-hidden')).not.toBeNull();
    const lineas = todos('registro-linea');
    expect(lineas.map((l) => l.dataset['clave'])).toEqual(['registro', 'soat', 'rtm', 'limitaciones']);
    expect(lineas.map((l) => l.dataset['tono'])).toEqual(['ok', 'ok', 'ok', 'aviso']);
    const rtm = lineas[2];
    expect(rtm?.querySelector('.rotulo')?.getAttribute('aria-hidden')).toBe('true');
    expect(rtm?.querySelector('.qx-visually-hidden')?.textContent).toBe('Revisión técnico-mecánica: ');
    expect(rtm?.textContent).toContain('No exigible hasta 15/03/2027');
    expect(lineas[3]?.textContent).toContain('Prenda · Banco de demostración S.A.');
    expect(raiz.textContent).not.toContain('Opinar');
    const detalle = porTestid('btn-ver-detalle-runt') as HTMLButtonElement;
    expect(detalle.getAttribute('aria-label')).toBe('Ver detalle: Registro RUNT');
    const abiertos: unknown[] = [];
    fixture.componentInstance.verDetalle.subscribe(() => abiertos.push(true));
    detalle.click();
    expect(abiertos).toHaveLength(1);
    expect(porTestid('btn-reintentar-registros')).toBeNull();
  });

  it('propietario: nombre con documento, licencia, SIMIT en pesos y la reincidencia', async () => {
    const { todos } = await pintar(TarjetaRegistroComponent, { tarjeta: tarjeta(lista(), 1) });
    const texto = todos('registro-linea').map((l) => [...l.querySelectorAll('p')].map((p) => (p.textContent ?? '').replace(/\u00a0/g, ' ').trim()).join(' '));
    expect(texto).toEqual([
      'Propietario: Laura Marcela Gómez Restrepo CC 1.036.654.821',
      'Licencia: Licencia de conducción: Vigente · B1',
      'SIMIT: Comparendos en SIMIT: 1 pendiente · $ 711.750',
      'Reincidencia: Reincidencia en la misma infracción: C.02 el 08/05/2026',
    ]);
  });

  it('cargando: esqueleto del alto de la tarjeta y aria-busy; error: motivo, código y «Reintentar»; sin API: sin reintento', async () => {
    const cargando = await pintar(TarjetaRegistroComponent, { tarjeta: tarjeta(FICHA_CARGANDO) });
    expect(cargando.raiz.getAttribute('aria-busy')).toBe('true');
    expect(cargando.porTestid('registro-cargando')).not.toBeNull();
    expect(cargando.porTestid('distintivo-simulado')).toBeNull();
    expect(cargando.porTestid('btn-ver-detalle-runt')).not.toBeNull();

    TestBed.resetTestingModule();
    const error = await pintar(TarjetaRegistroComponent, { tarjeta: tarjeta({ estado: 'error', codigo: 'FICHA-RED', mensaje: 'Sin conexión con la API.' }) });
    expect(error.raiz.getAttribute('aria-busy')).toBeNull();
    expect(error.porTestid('registro-mensaje')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Sin conexión con la API. (FICHA-RED)');
    const reintentos: unknown[] = [];
    error.fixture.componentInstance.reintentar.subscribe(() => reintentos.push(true));
    const boton = error.porTestid('btn-reintentar-registros') as HTMLButtonElement;
    expect(boton.getAttribute('aria-label')).toBe('Reintentar la consulta de los registros RUNT y SIMIT');
    boton.click();
    expect(reintentos).toHaveLength(1);

    TestBed.resetTestingModule();
    const sinApi = await pintar(TarjetaRegistroComponent, { tarjeta: tarjeta(FICHA_NO_CONFIGURADA, 1) });
    expect(sinApi.porTestid('registro-mensaje')?.textContent).toContain('FICHA-SIN-API');
    expect(sinApi.porTestid('btn-reintentar-registros')).toBeNull();
  });
});

describe('PanelAfirmacionesComponent con registros', () => {
  it('los registros van tras la custodia en la misma rejilla y antes del pico y placa; «Detalle» abre «registros»', async () => {
    const d = expedienteCompleto();
    const pico = { tipo: 'picoplaca', titulo: 'Pico y placa', grupo: 'infraccion', vacia: false, mensajeVacio: '', afirmaciones: [], integra: null } as const;
    const { fixture, raiz, porTestid } = await pintar(PanelAfirmacionesComponent, {
      tarjetas: [...tarjetasAfirmacion(d, {}, null), pico],
      registros: tarjetasRegistro(lista(), CONTEXTO),
    });
    expect([...raiz.children].map((c) => (c as HTMLElement).dataset['tipo'])).toEqual(['infraccion', 'vehiculo', 'evaluacion', 'hechos', 'cadena', 'runt', 'propietario', 'picoplaca']);
    expect(raiz.querySelector('[data-tipo="picoplaca"]')?.classList.contains('ancha')).toBe(true);
    expect(raiz.querySelector('[data-tipo="runt"]')?.classList.contains('ancha')).toBe(false);
    const abiertos: string[] = [];
    fixture.componentInstance.verDetalle.subscribe((g) => abiertos.push(g));
    porTestid('btn-ver-detalle-propietario')?.click();
    expect(abiertos).toEqual(['registros']);
  });
});

describe('RegistrosIntegradosComponent', () => {
  it('ficha completa en bloques con encabezados, listas de definición y el aviso fijo de datos simulados', async () => {
    const { raiz, porTestid } = await pintar(RegistrosIntegradosComponent, { estado: lista(), contexto: CONTEXTO });
    expect(porTestid('aviso-registros-simulados')?.textContent).toContain('La conexión con RUNT y SIMIT se hace cambiando el proveedor de la API');
    expect([...raiz.querySelectorAll('h3')].map((h) => h.textContent?.trim())).toEqual([
      'Vehículo',
      'SOAT y revisión técnico-mecánica',
      'Propietario',
      'Licencia de conducción del propietario',
      'Estado de cuenta SIMIT',
      'Fuentes consultadas',
    ]);
    expect([...raiz.querySelectorAll('h4')].map((h) => h.textContent?.trim())).toEqual(['Identificación', 'Características', 'Registro y limitaciones', 'SOAT', 'Revisión técnico-mecánica']);
    for (const seccion of raiz.querySelectorAll('section')) {
      expect(raiz.querySelector(`#${seccion.getAttribute('aria-labelledby') ?? 'x'}`)?.tagName).toBe('H3');
    }
    // dl → div → dt + dd.
    for (const dl of raiz.querySelectorAll('dl')) {
      for (const hijo of dl.children) {
        expect(hijo.tagName).toBe('DIV');
        expect([...hijo.children].map((c) => c.tagName)).toEqual(['DT', 'DD']);
      }
    }
    const texto = raiz.textContent ?? '';
    for (const dato of ['9FBHSRAJBNM104582', 'K4MA690Q104582', 'WAGON', '1.598 cc', 'Secretaría de Movilidad de Medellín', 'Banco de demostración S.A.', '1301845527', 'Laura Marcela Gómez Restrepo', 'Cédula de ciudadanía · CC 1.036.654.821', 'Calle 44 # 79-35, apto 402', '+57 300 555 0142', 'laura.gomez@correo.example', '22/07/2029']) {
      expect(texto, dato).toContain(dato);
    }
    expect(porTestid('registros-consulta')?.querySelector('qx-plate-tag')).not.toBeNull();
  });

  it('tablas con caption y scope, regiones desplazables con nombre y foco; la reincidencia se marca con texto', async () => {
    const { raiz, porTestid, todos } = await pintar(RegistrosIntegradosComponent, { estado: lista(), contexto: CONTEXTO });
    const tablas = [...raiz.querySelectorAll('table')];
    expect(tablas.map((t) => t.dataset['testid'])).toEqual(['tabla-categorias', 'tabla-comparendos', 'tabla-fuentes']);
    for (const t of tablas) {
      expect(t.querySelector('caption')?.textContent?.trim().length).toBeGreaterThan(0);
      expect([...t.querySelectorAll('thead th')].every((th) => th.getAttribute('scope') === 'col')).toBe(true);
      expect([...t.querySelectorAll('tbody th')].every((th) => th.getAttribute('scope') === 'row')).toBe(true);
      const region = t.closest('[role="region"]');
      expect(region?.getAttribute('tabindex')).toBe('0');
      expect(raiz.querySelector(`#${region?.getAttribute('aria-labelledby') ?? 'x'}`)?.tagName).toBe('CAPTION');
    }
    const filas = todos('fila-comparendo');
    expect(filas.map((f) => f.querySelector('th')?.textContent)).toEqual(['05001000000045218734', '05001000000039102256']);
    expect(filas[0]?.dataset['reincide']).toBe('true');
    expect(filas[0]?.textContent).toContain('Reincidencia');
    expect(filas[1]?.dataset['reincide']).toBeUndefined();
    expect(porTestid('registros-reincidencia')?.textContent).toContain('código C.02');
    expect(todos('fila-comparendo')[0]?.textContent?.replace(/\u00a0/g, ' ')).toContain('$ 711.750');
    expect(porTestid('tabla-fuentes')?.textContent).toContain('Simulado');
  });

  it('proveedor real: sin el aviso de simulados; secciones que su fuente no tiene dicen por qué', async () => {
    const real = ficha({
      simulado: false,
      fuentes: [
        { sistema: 'runt_vehiculos', modo: 'real', estado: 'sin_resultado' },
        { sistema: 'runt_personas', modo: 'real', estado: 'no_disponible' },
        { sistema: 'runt_licencias', modo: 'real', estado: 'no_disponible' },
        { sistema: 'simit', modo: 'real', estado: 'ok' },
      ],
      vehiculo: null,
      propietario: null,
      licencia: null,
    });
    const { raiz, porTestid } = await pintar(RegistrosIntegradosComponent, { estado: lista(real), contexto: CONTEXTO });
    expect(porTestid('aviso-registros-simulados')).toBeNull();
    expect(porTestid('registros-bloque-soat-rtm')).toBeNull();
    expect(porTestid('registros-bloque-vehiculo')?.textContent).toContain('RUNT · vehículos: sin registro para esta placa');
    expect(porTestid('registros-bloque-propietario')?.textContent).toContain('RUNT · personas: no respondió');
    expect(raiz.textContent).not.toContain('Laura Marcela');
  });

  it('cargando, sin placa, sin API y error con «Reintentar»', async () => {
    const cargando = await pintar(RegistrosIntegradosComponent, { estado: FICHA_CARGANDO });
    expect(cargando.raiz.getAttribute('aria-busy')).toBe('true');
    expect(cargando.porTestid('registros-cargando')).not.toBeNull();

    TestBed.resetTestingModule();
    const sinPlaca = await pintar(RegistrosIntegradosComponent, { estado: { estado: 'sin_placa', ficha: ficha({ estado: 'sin_placa', placa: null, fuentes: [], vehiculo: null, propietario: null, licencia: null, simit: null }) } });
    expect(sinPlaca.porTestid('registros-sin-placa')?.textContent).toContain('Sin placa legible: no se consultan los registros');
    expect(sinPlaca.raiz.querySelector('table')).toBeNull();

    TestBed.resetTestingModule();
    const sinApi = await pintar(RegistrosIntegradosComponent, { estado: FICHA_NO_CONFIGURADA });
    expect(sinApi.porTestid('registros-sin-api')?.textContent).toContain('FICHA-SIN-API');

    TestBed.resetTestingModule();
    const error = await pintar(RegistrosIntegradosComponent, { estado: { estado: 'error', codigo: 'FICHA-SERVIDOR', mensaje: 'Los registros no respondieron.' } });
    expect(error.porTestid('registros-error')?.textContent).toContain('(FICHA-SERVIDOR)');
    const reintentos: unknown[] = [];
    error.fixture.componentInstance.reintentar.subscribe(() => reintentos.push(true));
    error.porTestid('btn-reintentar-registros-detalle')?.click();
    expect(reintentos).toHaveLength(1);
  });
});

describe('barrera de la ruta: la ciudadanía no llega al expediente ni a sus registros', () => {
  function sesion(rol: RolUsuario | null, anonima = false) {
    const usuario = signal({ anonima });
    const rolSenal = signal(rol);
    return {
      rol: rolSenal,
      usuario,
      tieneSesion: computed(() => usuario() !== null),
      esAnonimo: computed(() => usuario().anonima),
      listo: () => Promise.resolve(),
      refrescarRol: vi.fn(async () => rolSenal()),
    };
  }

  async function navegar(rol: RolUsuario | null, anonima = false) {
    TestBed.configureTestingModule({ providers: [provideRouter(rutasPorSuperficie('todo')), { provide: SesionService, useValue: sesion(rol, anonima) }] });
    const router = TestBed.inject(Router);
    await router.navigateByUrl(`/backoffice/${REPORTE}`);
    let nodo = router.routerState.snapshot.root;
    while (nodo.firstChild) nodo = nodo.firstChild;
    return { router, componente: nodo.component };
  }

  it('con rol ciudadano la URL pinta «sin acceso»; con sesión anónima va a /entrar; el validador sí llega', async () => {
    expect((await navegar('ciudadano')).componente).toBe(SinAccesoComponent);
    TestBed.resetTestingModule();
    const anonima = await navegar('ciudadano', true);
    expect(anonima.router.url).toMatch(/^\/entrar\?volver=/);
    expect(anonima.componente).not.toBe(ExpedienteComponent);
    TestBed.resetTestingModule();
    expect((await navegar('validador')).componente).toBe(ExpedienteComponent);
  });
});
