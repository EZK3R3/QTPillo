import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { SupabaseService } from '../../../compartido/clientes/supabase.service';
import { COLUMNAS_EXCLUIDAS_AUDITORIA, TAMANO_PAGINA_AUDITORIA, TAMANO_PAGINA_AUDITORIA_INTEGRACION } from '../admin/auditoria.logica';
import { clienteSupabaseFalso, filas, type ConsultaFalsa, type ResponderFalso } from '../admin/cliente-supabase.fixtures';
import { CLAVE_MODO_DEMO, FILTRO_ACCIONES_INTEGRACION, IntegracionService, leerModoDemo, sondearServicio } from './integracion.service';

const UID = '11111111-2222-3333-4444-555555555555';

function montar(responder: ResponderFalso) {
  const { cliente, consultas } = clienteSupabaseFalso(responder);
  const supabase = { configurado: true, cliente: { ...cliente, auth: { getSession: async () => ({ data: { session: { access_token: 'jwt.de.sesion' } } }) } } };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [{ provide: SupabaseService, useValue: supabase }] });
  return { servicio: TestBed.inject(IntegracionService), consultas };
}

const ultima = (consultas: ConsultaFalsa[]) => consultas[consultas.length - 1];
const filtro = { desde: '2026-09-01', hasta: '2026-09-22', clienteId: '', resultado: '' } as const;

describe('auditoría de integración (E6)', () => {
  it('pide solo acciones de integración y nunca las columnas sensibles', async () => {
    const { servicio, consultas } = montar(() => filas([]));
    await servicio.auditoriaIntegracion(filtro);
    const consulta = ultima(consultas);
    expect(consulta.tabla).toBe('auditoria_log');
    expect(consulta.filtros.find((f) => f.operador === 'or')?.columna).toBe(FILTRO_ACCIONES_INTEGRACION);
    const columnas = (consulta.columnas ?? '').split(', ');
    for (const prohibida of COLUMNAS_EXCLUIDAS_AUDITORIA) expect(columnas).not.toContain(prohibida);
    expect(columnas).toContain('cliente_integracion_id');
    expect(FILTRO_ACCIONES_INTEGRACION).toBe('accion.like.integracion.%,accion.like.mcp.%');
  });

  it('un validador filtra por su uid sin seleccionarlo; la administración no filtra por actor', async () => {
    const { servicio, consultas } = montar(() => filas([]));
    await servicio.auditoriaIntegracion(filtro, UID);
    const conValidador = ultima(consultas);
    expect(conValidador.filtros.find((f) => f.columna === 'actor_id')?.valor).toBe(UID);
    expect((conValidador.columnas ?? '').split(', ')).not.toContain('actor_id');

    await servicio.auditoriaIntegracion(filtro, null);
    expect(ultima(consultas).filtros.some((f) => f.columna === 'actor_id')).toBe(false);
  });

  it('aplica cliente, resultado y el rango de fechas, y dice si hay página siguiente', async () => {
    const filasConSiguiente = Array.from({ length: TAMANO_PAGINA_AUDITORIA_INTEGRACION + 1 }, (_, i) => ({
      id: i,
      ocurrido_en: '2026-09-20T12:00:00Z',
      accion: 'mcp.consultar_expediente',
      cliente_integracion_id: 'c1',
      objeto_tipo: 'reporte',
      reporte_id: null,
      resultado: 'ok',
      duracion_ms: 12,
    }));
    const { servicio, consultas } = montar(() => filas(filasConSiguiente));
    const pagina = await servicio.auditoriaIntegracion({ ...filtro, clienteId: 'c1', resultado: 'ok' }, null, 1);
    expect(pagina.filas).toHaveLength(TAMANO_PAGINA_AUDITORIA_INTEGRACION);
    expect(pagina.hayMas).toBe(true);
    const consulta = ultima(consultas);
    expect(consulta.filtros.find((f) => f.columna === 'cliente_integracion_id')?.valor).toBe('c1');
    expect(consulta.filtros.find((f) => f.columna === 'resultado')?.valor).toBe('ok');
    expect(consulta.filtros.some((f) => f.operador === 'gte' && f.columna === 'ocurrido_en')).toBe(true);
    expect(consulta.rango).toEqual([TAMANO_PAGINA_AUDITORIA_INTEGRACION, 2 * TAMANO_PAGINA_AUDITORIA_INTEGRACION]);
  });

  it('Integración pagina de 10 en 10 y no reutiliza el tamaño de la auditoría de administración', async () => {
    expect(TAMANO_PAGINA_AUDITORIA_INTEGRACION).toBe(10);
    expect(TAMANO_PAGINA_AUDITORIA).toBe(25);
  });

  it('la última llamada degrada a null si la sesión no puede leer la auditoría', async () => {
    const { servicio } = montar((c) => (c.tabla === 'auditoria_log' ? { data: null, error: { code: '42501' } } : filas([])));
    expect(await servicio.ultimaLlamada()).toBeNull();
  });
});

describe('modo demo', () => {
  it('lee la versión vigente de la clave integracion_demo', async () => {
    const { servicio, consultas } = montar(() => filas([{ valor: { version: 1, activo: true, expediente_demo: 'QTP-2026-000123', ocultar: ['rechazar'] }, version: 2, vigente_desde: 'x' }]));
    const demo = await servicio.modoDemo();
    expect(demo).toEqual({ activo: true, clienteDemo: null, expedienteDemo: 'QTP-2026-000123', ocultar: ['rechazar'] });
    const consulta = ultima(consultas);
    expect(consulta.tabla).toBe('configuraciones');
    expect(consulta.filtros.find((f) => f.columna === 'clave')?.valor).toBe(CLAVE_MODO_DEMO);
    expect(consulta.filtros.some((f) => f.operador === 'is' && f.columna === 'vigente_hasta')).toBe(true);
  });

  it('sin fila vigente o con un valor raro no hay modo demo', async () => {
    const { servicio } = montar(() => filas([]));
    expect(await servicio.modoDemo()).toBeNull();
    expect(leerModoDemo(null)).toBeNull();
    expect(leerModoDemo([])).toBeNull();
    expect(leerModoDemo({})).toEqual({ activo: false, clienteDemo: null, expedienteDemo: null, ocultar: [] });
    expect(leerModoDemo({ activo: 'sí', ocultar: ['rechazar', 'inventada', 7] })).toEqual({
      activo: false,
      clienteDemo: null,
      expedienteDemo: null,
      ocultar: ['rechazar'],
    });
  });

  it('se publica por la RPC auditada, nunca con un INSERT directo', async () => {
    const { servicio, consultas } = montar(() => filas('id-nuevo'));
    await servicio.publicarModoDemo({ version: 1, activo: true, expediente_demo: 'QTP-2026-000123', ocultar: [] }, '  demo del reto  ');
    const consulta = ultima(consultas);
    expect(consulta.rpc).toBe('publicar_configuracion');
    expect(consulta.operacion).toBe('rpc');
    expect(consulta.argumentos).toMatchObject({ p_clave: CLAVE_MODO_DEMO, p_descripcion: 'demo del reto' });
  });
});

describe('custodia y sesión', () => {
  it('resuelve el reporte del expediente y sus últimos eventos de custodia sin datos personales', async () => {
    const { servicio, consultas } = montar((c) =>
      c.tabla === 'reportes' ? filas([{ id: 'r-1' }]) : filas([{ secuencia: 7, accion: 'decision_registrada', actor_tipo: 'validador', ocurrido_en: 'x', hash: 'abc' }]),
    );
    expect(await servicio.reporteDeExpediente('QTP-2026-000123')).toBe('r-1');
    const eventos = await servicio.custodiaDe('r-1', 1);
    expect(eventos[0]).toEqual({ secuencia: 7, accion: 'decision_registrada', actorTipo: 'validador', ocurridoEn: 'x', hash: 'abc' });
    expect((ultima(consultas).columnas ?? '').split(', ')).not.toContain('firma');
  });

  it('degrada a null o vacío si la RLS no deja leer', async () => {
    const { servicio } = montar(() => ({ data: null, error: { code: '42501' } }));
    expect(await servicio.reporteDeExpediente('QTP-2026-000123')).toBeNull();
    expect(await servicio.custodiaDe('r-1')).toEqual([]);
  });

  it('el JWT del validador sale de la sesión activa y no se guarda', async () => {
    const { servicio } = montar(() => filas([]));
    expect(await servicio.jwtValidador()).toBe('jwt.de.sesion');
  });
});

describe('sondeo de salud', () => {
  const respuestaOk = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'content-type': 'application/json' } });

  it('sin base no llama a nadie', async () => {
    let llamadas = 0;
    const salud = await sondearServicio({ nombre: 'mcp', base: '', ruta: '/salud', peticion: async () => { llamadas++; return respuestaOk({}); } });
    expect(salud).toMatchObject({ estado: 'sin_configurar', url: '', httpEstado: null });
    expect(llamadas).toBe(0);
  });

  it('el MCP declara versión, transporte y FastMCP; la API no trae detalle', async () => {
    let instante = 1000;
    const salud = await sondearServicio({
      nombre: 'mcp',
      base: 'https://mcp.qtpillo.test/',
      ruta: '/salud',
      ahora: () => (instante += 120),
      peticion: async () => respuestaOk({ estado: 'ok', version: '0.1.0', transporte: 'http', fastmcp: '3.2.4' }),
    });
    expect(salud.url).toBe('https://mcp.qtpillo.test/salud');
    expect(salud.estado).toBe('ok');
    expect(salud.detalle).toMatchObject({ fastmcp: '3.2.4', transporte: 'http' });

    const api = await sondearServicio({ nombre: 'api', base: 'https://api.qtpillo.test', ruta: '/v1/salud', peticion: async () => respuestaOk({ estado: 'ok' }) });
    expect(api.detalle).toBeNull();
  });

  it('un 503 o un fallo de red dejan el servicio caído, sin excepción', async () => {
    const caido = await sondearServicio({ nombre: 'api', base: 'https://api.qtpillo.test', ruta: '/v1/salud', peticion: async () => respuestaOk({}, 503) });
    expect(caido.estado).toBe('caido');
    const sinRed = await sondearServicio({
      nombre: 'api',
      base: 'https://api.qtpillo.test',
      ruta: '/v1/salud',
      peticion: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    expect(sinRed).toMatchObject({ estado: 'caido', httpEstado: null });
  });

  it('una respuesta lenta queda degradada', async () => {
    let instante = 0;
    const lento = await sondearServicio({
      nombre: 'api',
      base: 'https://api.qtpillo.test',
      ruta: '/v1/salud',
      ahora: () => (instante += 5000),
      peticion: async () => respuestaOk({}),
    });
    expect(lento.estado).toBe('degradado');
  });
});
