import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideEchartsCore } from 'ngx-echarts';
import { vi } from 'vitest';

import { SesionService } from '../../../compartido/clientes/sesion.service';
import { MENSAJE_FALTAN_OBLIGATORIOS } from '../../../compartido/ui/boton.component';
import { CIUDAD_SINTETICA, INFRACCIONES_SINTETICAS, MAPA_CALOR_SINTETICO, MAPA_CALOR_VACIO, SERIE_SINTETICA } from './mapa-calor.fixtures';
import { ErrorFormaMapa, NOMBRE_LIMITE, rangoPorDefecto, type ArgumentosMapaCalor, type GeoJsonMapa, type RespuestaMapaCalor } from './mapa-calor.logica';
import { MapaCalorComponent } from './mapa-calor.component';
import { REGISTRAR_MAPA } from './registro-mapas';
import type { ArgumentosSerie, FilaSerie } from './serie-reportes.logica';
import { MapaService, type CiudadConLimite } from './servicios/mapa.service';

const CIUDAD: CiudadConLimite = { codigoDane: CIUDAD_SINTETICA.codigo_dane, nombre: CIUDAD_SINTETICA.nombre, limite: CIUDAD_SINTETICA.limite };

const tick = () => new Promise<void>((resolver) => setTimeout(resolver, 0));

async function esperarA(condicion: () => boolean, ms = 2000): Promise<void> {
  const limite = Date.now() + ms;
  while (!condicion()) {
    if (Date.now() > limite) throw new Error('Se agotó la espera');
    await new Promise((resolver) => setTimeout(resolver, 5));
  }
}

/** ECharts falso para `qx-grafica`: registra `setOption` sin dibujar (jsdom no mide ni pinta). */
function echartsFalso() {
  const setOption = vi.fn();
  const instancia = { setOption, resize: vi.fn(), dispose: vi.fn(), isDisposed: () => false, on: vi.fn(), off: vi.fn(), showLoading: vi.fn(), hideLoading: vi.fn() };
  return { modulo: { init: vi.fn(() => instancia) }, setOption };
}

type ConsultaMapa = (argumentos: ArgumentosMapaCalor) => Promise<RespuestaMapaCalor>;
type ConsultaSerie = (argumentos: ArgumentosSerie) => Promise<FilaSerie[]>;

interface Opciones {
  ciudades?: CiudadConLimite[];
  mapa?: ConsultaMapa;
  serie?: ConsultaSerie;
}

async function montar(opciones: Opciones = {}) {
  (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe(): void {
      /* nada */
    }
    unobserve(): void {
      /* nada */
    }
    disconnect(): void {
      /* nada */
    }
  };
  const servicio = {
    ciudadesConLimite: vi.fn(async () => opciones.ciudades ?? [CIUDAD]),
    codigos: vi.fn(async () => INFRACCIONES_SINTETICAS.map((i) => ({ codigo: i.codigo, descripcion: i.descripcion }))),
    mapaCalor: vi.fn<ConsultaMapa>(opciones.mapa ?? (async () => MAPA_CALOR_SINTETICO)),
    serie: vi.fn<ConsultaSerie>(opciones.serie ?? (async () => [...SERIE_SINTETICA])),
  };
  const registrar = vi.fn<(nombre: string, geo: GeoJsonMapa) => void>();
  const falso = echartsFalso();
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideEchartsCore({ echarts: falso.modulo }),
      { provide: MapaService, useValue: servicio },
      { provide: REGISTRAR_MAPA, useValue: registrar },
      { provide: SesionService, useValue: { rol: signal('validador'), usuario: signal(null), cerrarSesion: vi.fn(async () => undefined) } },
    ],
  });
  const fixture = TestBed.createComponent(MapaCalorComponent);
  // Zoneless: `whenStable()` no espera las cadenas de promesas de los dobles; una macrotarea las vacía.
  const refrescar = async () => {
    await tick();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await refrescar();
  await refrescar();
  const raiz = fixture.nativeElement as HTMLElement;
  const por = <T extends HTMLElement>(testid: string) => raiz.querySelector<T>(`[data-testid="${testid}"]`);
  const fijar = async (testid: string, valor: string) => {
    const control = por<HTMLInputElement | HTMLSelectElement>(testid)!;
    control.value = valor;
    control.dispatchEvent(new Event('change', { bubbles: true }));
    await refrescar();
  };
  const marcar = async (testid: string, marcado: boolean) => {
    const control = por<HTMLInputElement>(testid)!;
    control.checked = marcado;
    control.dispatchEvent(new Event('change', { bubbles: true }));
    await refrescar();
  };
  const consultar = async () => {
    por<HTMLFormElement>('filtros-mapa')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await refrescar();
    await refrescar();
  };
  return { fixture, raiz, por, fijar, marcar, consultar, refrescar, servicio, registrar, falso };
}

describe('MapaCalorComponent', () => {
  it('carga las ciudades con límite y los códigos, propone los últimos 30 días y 500 m, y no consulta nada hasta que se pide', async () => {
    const { por, servicio } = await montar();
    expect(por('pantalla-mapa')).not.toBeNull();
    expect(servicio.ciudadesConLimite).toHaveBeenCalledTimes(1);
    expect(servicio.codigos).toHaveBeenCalledTimes(1);
    expect(servicio.mapaCalor).not.toHaveBeenCalled();
    expect(servicio.serie).not.toHaveBeenCalled();

    const ciudad = por<HTMLSelectElement>('filtro-ciudad')!;
    expect(ciudad.value).toBe(CIUDAD.codigoDane);
    expect(ciudad.options[0]!.textContent).toBe('Ciudad Sintética');
    const rango = rangoPorDefecto();
    expect(por<HTMLInputElement>('filtro-desde')!.value).toBe(rango.desde);
    expect(por<HTMLInputElement>('filtro-hasta')!.value).toBe(rango.hasta);
    expect(por<HTMLSelectElement>('filtro-celda')!.value).toBe('500');
    expect(por('filtro-estados')!.querySelectorAll('input[type="checkbox"]')).toHaveLength(9);
    expect(por('filtro-codigos')!.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
    expect(por('estado-vacio-mapa')).not.toBeNull();
    expect(por('error-filtros')).toBeNull();
    expect(por<HTMLButtonElement>('btn-aplicar-filtros')!.disabled).toBe(false);
    expect(por('k-minimo')).toBeNull();
    expect(por('serie-pendiente')).not.toBeNull();
  });

  it('un rango inválido muestra el error, deshabilita el botón y no llama a la base ni al enviar el formulario', async () => {
    const { por, fijar, consultar, servicio } = await montar();
    await fijar('filtro-desde', '2026-09-15');
    await fijar('filtro-hasta', '2026-09-01');
    expect(por('error-filtros')?.textContent).toContain('La fecha inicial debe ser igual o anterior a la final.');
    expect(por<HTMLButtonElement>('btn-aplicar-filtros')!.disabled).toBe(true);
    await consultar();
    expect(servicio.mapaCalor).not.toHaveBeenCalled();
    expect(servicio.serie).not.toHaveBeenCalled();

    // 2026-09-15 → 2027-09-16 son 366 días (válido); un día más ya se bloquea.
    await fijar('filtro-hasta', '2027-09-16');
    expect(por('error-filtros')).toBeNull();
    await fijar('filtro-hasta', '2027-09-17');
    expect(por('error-filtros')?.textContent).toContain('no puede superar 366 días');
    expect(por<HTMLButtonElement>('btn-aplicar-filtros')!.disabled).toBe(true);
  });

  it('con una fecha obligatoria vacía deshabilita el botón y muestra «Faltan campos obligatorios»', async () => {
    const { por, fijar } = await montar();
    await fijar('filtro-desde', '');

    expect(por<HTMLButtonElement>('btn-aplicar-filtros')!.disabled).toBe(true);
    expect(por('btn-aplicar-filtros-motivo')?.textContent).toBe(MENSAJE_FALTAN_OBLIGATORIOS);
  });

  it('un rango invertido bloquea el botón pero no es un «faltan campos»', async () => {
    const { por, fijar } = await montar();
    await fijar('filtro-desde', '2026-09-15');
    await fijar('filtro-hasta', '2026-09-01');

    expect(por('error-filtros')?.textContent).toContain('La fecha inicial debe ser igual o anterior a la final.');
    expect(por<HTMLButtonElement>('btn-aplicar-filtros')!.disabled).toBe(true);
    expect(por('btn-aplicar-filtros-motivo')).toBeNull();
  });

  it('con un filtro válido el botón queda habilitado y sin mensaje', async () => {
    const { por, fijar } = await montar();
    await fijar('filtro-desde', '2026-08-17');
    await fijar('filtro-hasta', '2026-09-15');

    expect(por<HTMLButtonElement>('btn-aplicar-filtros')!.disabled).toBe(false);
    expect(por('btn-aplicar-filtros-motivo')).toBeNull();
  });

  it('con filtros válidos consulta mapa y serie, registra el GeoJSON como objeto y muestra k_minimo, supresión, mapa y tablas', async () => {
    const { por, fijar, marcar, consultar, refrescar, servicio, registrar, falso } = await montar();
    await fijar('filtro-desde', '2026-08-17');
    await fijar('filtro-hasta', '2026-09-15');
    await fijar('filtro-celda', '1000');
    await marcar('filtro-estado-en_revision', true);
    await marcar('filtro-estado-aprobado', true);
    await marcar('filtro-estado-en_revision', false);
    await marcar('filtro-codigo-C.02', true);
    await consultar();

    expect(servicio.mapaCalor).toHaveBeenCalledTimes(1);
    expect(servicio.mapaCalor).toHaveBeenCalledWith({
      p_ciudad_id: '99999',
      p_desde: '2026-08-17',
      p_hasta: '2026-09-15',
      p_tamano_celda_m: 1000,
      p_estados: ['aprobado'],
      p_codigos: ['C.02'],
    });
    expect(servicio.serie).toHaveBeenCalledWith({
      p_desde: '2026-08-17',
      p_hasta: '2026-09-15',
      p_granularidad: 'dia',
      p_ciudad_id: '99999',
      p_estados: ['aprobado'],
      p_codigos: ['C.02'],
    });

    expect(registrar).toHaveBeenCalledTimes(1);
    const [nombre, geo] = registrar.mock.calls[0]!;
    expect(nombre).toBe('mapa-calor-99999-500-1');
    expect(typeof geo).toBe('object');
    expect(geo.features[0]!.properties.name).toBe(NOMBRE_LIMITE);
    expect(geo.features).toHaveLength(1 + MAPA_CALOR_SINTETICO.features.length);

    expect(por('k-minimo')!.textContent!.trim()).toBe('Celdas con al menos 5 reportes');
    expect(por('aviso-suprimidas')!.textContent).toContain('3 celdas suprimidas por tener menos de 5 reportes');
    expect(por('mapa-calor')).not.toBeNull();
    expect(por('estado-vacio-mapa')).toBeNull();
    expect(por('error-mapa')).toBeNull();

    por<HTMLButtonElement>('tabla-celdas-alternar')!.click();
    await refrescar();
    const filas = [...por('tabla-celdas')!.querySelectorAll('tbody tr')];
    expect(filas).toHaveLength(4);
    expect(filas[0]!.textContent).toContain('-1684:1382');
    expect(filas[0]!.textContent).toContain('12');

    expect(por('grafica-serie')).not.toBeNull();
    expect(por('tabla-serie')).not.toBeNull();
    expect(por('serie-pendiente')).toBeNull();

    const buscarOpcionMapa = () =>
      falso.setOption.mock.calls
        .map((c) => c[0] as Record<string, unknown>)
        .find((o) => Array.isArray(o['series']) && (o['series'] as Record<string, unknown>[])[0]?.['type'] === 'map');
    await esperarA(() => buscarOpcionMapa() !== undefined);
    const opcionMapa = buscarOpcionMapa()!;
    expect(JSON.stringify(opcionMapa)).not.toMatch(/coordinates/);
    expect((opcionMapa['series'] as Record<string, unknown>[])[0]!['map']).toBe('mapa-calor-99999-500-1');
  });

  it('cambiar la granularidad vuelve a pedir solo la serie; cambiar la agrupación no toca la red', async () => {
    const { por, fijar, consultar, refrescar, servicio } = await montar();
    await consultar();
    expect(servicio.serie).toHaveBeenCalledTimes(1);
    await fijar('selector-granularidad', 'semana');
    expect(servicio.serie).toHaveBeenCalledTimes(2);
    expect(servicio.serie.mock.calls[1]![0]).toMatchObject({ p_granularidad: 'semana' });
    expect(servicio.mapaCalor).toHaveBeenCalledTimes(1);
    await fijar('selector-granularidad', 'semana');
    expect(servicio.serie).toHaveBeenCalledTimes(2);

    await fijar('select-agrupar', 'codigo');
    expect(servicio.serie).toHaveBeenCalledTimes(2);
    por<HTMLButtonElement>('tabla-serie-alternar')!.click();
    await refrescar();
    const encabezados = () => [...por('tabla-serie')!.querySelectorAll('thead th')].map((th) => th.textContent!.trim());
    expect(encabezados()).toEqual(['Periodo', 'C.02', 'C.14', 'C.24', 'Sin clasificar', 'Total']);
    // Un valor fuera del contrato se ignora: la agrupación sigue por código.
    await fijar('select-agrupar', 'ciudad');
    expect(encabezados()).toEqual(['Periodo', 'C.02', 'C.14', 'C.24', 'Sin clasificar', 'Total']);
    expect(servicio.serie).toHaveBeenCalledTimes(2);
  });

  it('antes de consultar, cambiar la granularidad no llama a la base', async () => {
    const { fijar, servicio } = await montar();
    await fijar('selector-granularidad', 'semana');
    expect(servicio.serie).not.toHaveBeenCalled();
  });

  it('sin celdas publicables muestra el estado vacío honesto junto al k_minimo y el aviso de supresión', async () => {
    const { por, consultar, registrar } = await montar({ mapa: async () => MAPA_CALOR_VACIO, serie: async () => [] });
    await consultar();
    expect(por('k-minimo')).not.toBeNull();
    expect(por('aviso-suprimidas')!.textContent).toContain('2 celdas suprimidas');
    expect(por('estado-vacio-mapa')!.textContent).toContain('Sin celdas publicables');
    expect(por('mapa-calor')).toBeNull();
    expect(registrar).toHaveBeenCalledTimes(1);
    expect(por('estado-vacio-serie')).not.toBeNull();
    expect(por('grafica-serie')).toBeNull();
  });

  it('un 42501 de la base se traduce a MAP-ROL y una forma inesperada a MAP-FORMA, sin dibujar nada', async () => {
    const rol = await montar({
      mapa: async () => {
        throw { code: '42501', message: 'mapa_calor_no_autorizado: el mapa es de validacion' };
      },
      serie: async () => {
        throw { code: '42501', message: 'serie_no_autorizada' };
      },
    });
    await rol.consultar();
    expect(rol.por('error-mapa')!.textContent).toContain('MAP-ROL');
    expect(rol.por('error-serie')!.textContent).toContain('MAP-ROL');
    expect(rol.por('mapa-calor')).toBeNull();
    expect(rol.por('k-minimo')).toBeNull();
    expect(rol.por('estado-vacio-mapa')).toBeNull();
    expect(rol.registrar).not.toHaveBeenCalled();

    TestBed.resetTestingModule();
    const forma = await montar({
      mapa: async () => {
        throw new ErrorFormaMapa('mapa_calor_reportes');
      },
    });
    await forma.consultar();
    expect(forma.por('error-mapa')!.textContent).toContain('MAP-FORMA');
    expect(forma.por('grafica-serie')).not.toBeNull();
  });

  it('si no hay ciudades con límite, el filtro lo dice y el botón queda deshabilitado', async () => {
    const { por } = await montar({ ciudades: [] });
    expect(por<HTMLSelectElement>('filtro-ciudad')!.options[0]!.textContent).toBe('Sin ciudades con límite');
    expect(por('error-filtros')!.textContent).toContain('Elige una ciudad con límite publicado.');
    expect(por<HTMLButtonElement>('btn-aplicar-filtros')!.disabled).toBe(true);
  });

  it('si los catálogos fallan, avisa con el código, deja el botón bloqueado y no consulta', async () => {
    const { por, servicio } = await montarConCatalogoRoto();
    expect(por('error-catalogos')!.textContent).toContain('MAP-RED');
    expect((por('btn-aplicar-filtros') as HTMLButtonElement).disabled).toBe(true);
    expect(servicio.mapaCalor).not.toHaveBeenCalled();
  });
});

async function montarConCatalogoRoto() {
  const servicio = {
    ciudadesConLimite: vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }),
    codigos: vi.fn(async () => []),
    mapaCalor: vi.fn<ConsultaMapa>(),
    serie: vi.fn<ConsultaSerie>(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideEchartsCore({ echarts: echartsFalso().modulo }),
      { provide: MapaService, useValue: servicio },
      { provide: REGISTRAR_MAPA, useValue: vi.fn() },
      { provide: SesionService, useValue: { rol: signal('validador'), usuario: signal(null), cerrarSesion: vi.fn(async () => undefined) } },
    ],
  });
  const fixture = TestBed.createComponent(MapaCalorComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  await tick();
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  return { servicio, por: (testid: string) => raiz.querySelector(`[data-testid="${testid}"]`) };
}
