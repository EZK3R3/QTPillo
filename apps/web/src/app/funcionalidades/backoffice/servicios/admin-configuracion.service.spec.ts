import { TestBed } from '@angular/core/testing';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { clienteSupabaseFalso, fallo, filas, type ResponderFalso } from '../admin/cliente-supabase.fixtures';
import { AdminConfiguracionService } from './admin-configuracion.service';

/** E5.2 y DA-17 — lectura por PostgREST; la única escritura es la RPC `publicar_configuracion`. */
function montar(responder: ResponderFalso) {
  const { supabase, consultas } = clienteSupabaseFalso(responder);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: supabase }] });
  return { servicio: TestBed.inject(AdminConfiguracionService), consultas };
}

const fila = (version: number, vigenteHasta: string | null) => ({
  id: `cfg-${version}`,
  clave: 'mapa_calor',
  version,
  descripcion: version === 1 ? 'inicial' : null,
  vigente_desde: `2026-09-0${version}T00:00:00Z`,
  vigente_hasta: vigenteHasta,
  valor: { version: 1, k_minimo: 5 },
});

describe('AdminConfiguracionService', () => {
  it('versiones pide el historial de la clave de la más reciente a la primera, sin el valor', async () => {
    const { servicio, consultas } = montar(() => filas([fila(2, null), fila(1, '2026-09-02T00:00:00Z')]));
    const versiones = await servicio.versiones('mapa_calor');
    expect(versiones.map((v) => [v.version, v.vigenteHasta, v.descripcion])).toEqual([
      [2, null, null],
      [1, '2026-09-02T00:00:00Z', 'inicial'],
    ]);
    expect(consultas[0]).toMatchObject({
      tabla: 'configuraciones',
      operacion: 'select',
      filtros: [{ operador: 'eq', columna: 'clave', valor: 'mapa_calor' }],
      ordenes: [{ columna: 'version', ascendente: false }],
    });
    expect(consultas[0]?.columnas).not.toContain('valor');
  });

  it('vigente filtra vigente_hasta nulo, pide una sola fila con el valor y devuelve null si no hay', async () => {
    const { servicio, consultas } = montar((c) => filas(c.rango?.[1] === 0 ? [fila(2, null)] : []));
    const vigente = await servicio.vigente('mapa_calor');
    expect(vigente).toMatchObject({ id: 'cfg-2', version: 2, valor: { version: 1, k_minimo: 5 } });
    expect(consultas[0]).toMatchObject({
      filtros: [
        { operador: 'eq', columna: 'clave', valor: 'mapa_calor' },
        { operador: 'is', columna: 'vigente_hasta', valor: null },
      ],
      ordenes: [{ columna: 'version', ascendente: false }],
      rango: [0, 0],
    });
    expect(consultas[0]?.columnas).toContain('valor');
    TestBed.resetTestingModule();
    const vacio = montar(() => filas([]));
    expect(await vacio.servicio.vigente('metas_reto')).toBeNull();
  });

  it('publicar es una RPC con clave, valor y descripción opcional, y devuelve el id nuevo', async () => {
    const { servicio, consultas } = montar(() => filas('cfg-3'));
    await expect(servicio.publicar('mapa_calor', { version: 1, k_minimo: 6 }, '  Sube k  ')).resolves.toBe('cfg-3');
    await servicio.publicar('mapa_calor', { version: 1, k_minimo: 7 }, null);
    expect(consultas.map((c) => [c.rpc, c.argumentos])).toEqual([
      ['publicar_configuracion', { p_clave: 'mapa_calor', p_valor: { version: 1, k_minimo: 6 }, p_descripcion: 'Sube k' }],
      ['publicar_configuracion', { p_clave: 'mapa_calor', p_valor: { version: 1, k_minimo: 7 } }],
    ]);
    expect(consultas.every((c) => c.operacion === 'rpc')).toBe(true);
  });

  it('traduce el rechazo de la base: contrato, metas duplicadas y falta de rol', async () => {
    for (const [error, codigo] of [
      [{ code: '23514', message: 'new row for relation "configuraciones" violates check constraint "config_mapa_calor_esquema"' }, 'ADM-CONTRATO'],
      [{ code: '22023', message: 'metas_reto_duplicadas: familia, metrica, dimension_tipo y dimension_valor no se repiten' }, 'ADM-METAS-DUPLICADAS'],
      [{ code: '42501', message: 'publicar_configuracion_no_autorizado: solo la administracion publica configuraciones' }, 'ADM-ROL'],
    ] as const) {
      TestBed.resetTestingModule();
      const { servicio } = montar(() => fallo(error));
      await expect(servicio.publicar('mapa_calor', { version: 1, k_minimo: 1 }, null)).rejects.toMatchObject({ codigo });
    }
  });
});
