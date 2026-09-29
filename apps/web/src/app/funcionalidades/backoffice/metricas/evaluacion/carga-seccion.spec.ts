import { ErrorMetricas } from '../metricas.service';
import { CargaSeccion, codigoError } from './carga-seccion';

/** Estado de una sección del Resumen: pendiente → listo | error; releer conserva o vacía; solo cuenta la última petición. */

function diferida<T>() {
  let resolver!: (v: T) => void;
  let rechazar!: (e: unknown) => void;
  const promesa = new Promise<T>((ok, ko) => {
    resolver = ok;
    rechazar = ko;
  });
  return { promesa, resolver, rechazar };
}

describe('CargaSeccion', () => {
  it('empieza pendiente, queda lista con los datos y releer sin vaciar conserva lo mostrado mientras recarga', async () => {
    const carga = new CargaSeccion<number>();
    expect(carga.fuente()).toEqual({ estado: 'pendiente' });
    await carga.cargar(async () => 1, false);
    expect(carga.fuente()).toEqual({ estado: 'listo', datos: 1 });
    expect(carga.datos()).toBe(1);

    const d = diferida<number>();
    const pendiente = carga.cargar(() => d.promesa, false);
    expect(carga.datos()).toBe(1);
    expect(carga.recargando()).toBe(true);
    d.resolver(2);
    await pendiente;
    expect(carga.datos()).toBe(2);
    expect(carga.recargando()).toBe(false);
  });

  it('vaciar borra lo mostrado antes de pedir; un error deja su código', async () => {
    const carga = new CargaSeccion<number>();
    await carga.cargar(async () => 1, false);
    const d = diferida<number>();
    const pendiente = carga.cargar(() => d.promesa, true);
    expect(carga.fuente()).toEqual({ estado: 'pendiente' });
    expect(carga.recargando()).toBe(false);
    d.rechazar(new ErrorMetricas('MET-ROL', 'Sin permiso.'));
    await pendiente;
    expect(carga.fuente()).toEqual({ estado: 'error', codigo: 'MET-ROL' });
    expect(carga.datos()).toBeNull();
  });

  it('solo cuenta la última petición; fijar descarta las anteriores', async () => {
    const carga = new CargaSeccion<string>();
    const lenta = diferida<string>();
    const primera = carga.cargar(() => lenta.promesa, true);
    await carga.cargar(async () => 'rápida', true);
    lenta.resolver('lenta');
    await primera;
    expect(carga.datos()).toBe('rápida');

    const otra = diferida<string>();
    const tercera = carga.cargar(() => otra.promesa, false);
    carga.fijar('fija');
    otra.rechazar(new Error('tarde'));
    await tercera;
    expect(carga.fuente()).toEqual({ estado: 'listo', datos: 'fija' });
    expect(carga.recargando()).toBe(false);
  });

  it('codigoError traduce un error crudo de PostgREST', () => {
    expect(codigoError({ code: '42501', message: 'permission denied' })).toBe('MET-ROL');
    expect(codigoError(new ErrorMetricas('MET-CONTRATO', 'x'))).toBe('MET-CONTRATO');
  });
});
