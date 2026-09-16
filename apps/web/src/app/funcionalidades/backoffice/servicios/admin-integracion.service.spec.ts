import { TestBed } from '@angular/core/testing';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { clienteSupabaseFalso, fallo, filas, type ResponderFalso } from '../admin/cliente-supabase.fixtures';
import { AdminIntegracionService } from './admin-integracion.service';

/**
 * E4 y E6.1 — clientes de integración y claves de firma: lecturas sin `api_key_hash` ni `creado_por`,
 * escrituras solo por RPC y la api key devuelta una vez, sin tocarla.
 */
function montar(responder: ResponderFalso) {
  const { supabase, consultas } = clienteSupabaseFalso(responder);
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: supabase }] });
  return { servicio: TestBed.inject(AdminIntegracionService), consultas };
}

describe('AdminIntegracionService', () => {
  it('lista clientes sin api_key_hash ni creado_por, activos primero', async () => {
    const { servicio, consultas } = montar(() =>
      filas([{ id: 'c1', nombre: 'Innti', prefijo_clave: 'qtp_ab12', scopes: ['expedientes:leer'], activo: true, expira_en: null, ultimo_uso_en: null, creado_en: '2026-09-01T00:00:00Z' }]),
    );
    const [cliente] = await servicio.clientes();
    expect(cliente).toEqual({ id: 'c1', nombre: 'Innti', prefijoClave: 'qtp_ab12', scopes: ['expedientes:leer'], activo: true, expiraEn: null, ultimoUsoEn: null, creadoEn: '2026-09-01T00:00:00Z' });
    expect(consultas[0]?.columnas).not.toMatch(/api_key_hash|creado_por/);
    expect(consultas[0]?.ordenes).toEqual([
      { columna: 'activo', ascendente: false },
      { columna: 'creado_en', ascendente: false },
    ]);
  });

  it('crear y rotar son RPC que devuelven una fila con la api key tal cual llega', async () => {
    const { servicio, consultas } = montar((c) =>
      filas(c.rpc === 'crear_cliente_integracion' ? [{ cliente_id: 'c9', prefijo_clave: 'qtp_zz99', api_key: 'qtp_zz99secreta' }] : [{ prefijo_clave: 'qtp_yy88', api_key: 'qtp_yy88nueva' }]),
    );
    const creada = await servicio.crearCliente(' Innti ', ['expedientes:leer', 'estadisticas:leer'], '2027-01-01T05:00:00.000Z');
    expect(creada).toEqual({ clienteId: 'c9', prefijoClave: 'qtp_zz99', apiKey: 'qtp_zz99secreta' });
    const rotada = await servicio.rotarCliente('c1');
    expect(rotada).toEqual({ clienteId: 'c1', prefijoClave: 'qtp_yy88', apiKey: 'qtp_yy88nueva' });
    await servicio.crearCliente('Sin expiración', ['expedientes:leer'], null);
    expect(consultas.map((c) => [c.rpc, c.argumentos, c.operacion])).toEqual([
      ['crear_cliente_integracion', { p_nombre: 'Innti', p_scopes: ['expedientes:leer', 'estadisticas:leer'], p_expira_en: '2027-01-01T05:00:00.000Z' }, 'rpc'],
      ['rotar_cliente_integracion', { p_cliente_id: 'c1' }, 'rpc'],
      ['crear_cliente_integracion', { p_nombre: 'Sin expiración', p_scopes: ['expedientes:leer'] }, 'rpc'],
    ]);
  });

  it('una RPC de clave que responde sin fila no se da por aplicada (ADM-DESC)', async () => {
    const { servicio } = montar(() => filas([]));
    await expect(servicio.crearCliente('Innti', ['expedientes:leer'], null)).rejects.toMatchObject({ codigo: 'ADM-DESC' });
    await expect(servicio.rotarCliente('c1')).rejects.toMatchObject({ codigo: 'ADM-DESC' });
  });

  it('cambiarActivo es una RPC void y traduce el cliente inexistente', async () => {
    const { servicio, consultas } = montar(() => filas(null));
    await expect(servicio.cambiarActivo('c1', false)).resolves.toBeUndefined();
    expect(consultas[0]).toMatchObject({ rpc: 'cambiar_activo_cliente_integracion', argumentos: { p_cliente_id: 'c1', p_activo: false } });
    TestBed.resetTestingModule();
    const roto = montar(() => fallo({ code: 'P0002', message: 'cliente_integracion_inexistente: c1' }));
    await expect(roto.servicio.cambiarActivo('c1', true)).rejects.toMatchObject({ codigo: 'ADM-SIN-FILA' });
  });

  it('claves lista sin la clave pública y registrar envía solo la pública en base64', async () => {
    const { servicio, consultas } = montar((c) =>
      c.operacion === 'rpc'
        ? filas('k2')
        : filas([{ id: 'k1', nombre: 'firma-2026', algoritmo: 'ed25519', huella: 'ab'.repeat(32), vigente_desde: '2026-09-01T00:00:00Z', vigente_hasta: null, creado_en: '2026-09-01T00:00:00Z' }]),
    );
    const [clave] = await servicio.claves();
    expect(clave).toMatchObject({ id: 'k1', nombre: 'firma-2026', algoritmo: 'ed25519', vigenteHasta: null });
    expect(consultas[0]?.columnas).not.toContain('clave_publica');
    await expect(servicio.registrarClave(' firma-2027 ', 'QUJD', 'k1')).resolves.toBe('k2');
    await servicio.registrarClave('firma-2028', 'QUJD', null);
    expect(consultas.slice(1).map((c) => c.argumentos)).toEqual([
      { p_nombre: 'firma-2027', p_clave_publica: 'QUJD', p_reemplaza_id: 'k1' },
      { p_nombre: 'firma-2028', p_clave_publica: 'QUJD' },
    ]);
  });

  it('traduce los rechazos de la base (clave inválida, ya cerrada, nombre repetido)', async () => {
    for (const [error, codigo] of [
      [{ code: '22023', message: 'clave_publica_invalida: se espera una clave publica Ed25519 de 32 bytes en base64' }, 'ADM-CLAVE-INVALIDA'],
      [{ code: '22023', message: 'clave_ya_cerrada: la clave a reemplazar ya no esta vigente' }, 'ADM-CLAVE-CERRADA'],
      [{ code: '23505', message: 'duplicate key value violates unique constraint "claves_firma_nombre_key"' }, 'ADM-NOMBRE'],
    ] as const) {
      TestBed.resetTestingModule();
      const { servicio } = montar(() => fallo(error));
      await expect(servicio.registrarClave('firma', 'QUJD', null)).rejects.toMatchObject({ codigo });
    }
  });
});
