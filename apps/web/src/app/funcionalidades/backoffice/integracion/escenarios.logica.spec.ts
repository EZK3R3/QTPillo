import { describe, expect, it, vi } from 'vitest';
import type { EscenarioIntegracionV1, Espera } from '@contratos/generated/ts/escenario_integracion.v1';

import type { RespuestaIntegracion } from '../../../compartido/clientes/integracion-cliente';
import {
  ORDEN_ESCENARIOS,
  cargarEscenarios,
  claveInvalida,
  ejecutarEscenario,
  escenarioVisible,
  evaluar,
  evaluarResultado,
  expedienteInexistente,
  generador,
  necesitaExpediente,
  preparacionEscenario,
  resolverArgumentos,
  resumir,
  valorEnRuta,
  variablesIniciales,
  type ContextoEscenario,
  type ContextoPreparacion,
  type PuertosEscenario,
  type ResultadoPaso,
} from './escenarios.logica';

const respuesta = (parcial: Partial<RespuestaIntegracion> = {}): RespuestaIntegracion => ({
  transporte: 'mcp',
  codigo: null,
  datos: null,
  duracionMs: 5,
  httpEstado: 200,
  ...parcial,
});

const puertos = (sobre: Partial<PuertosEscenario> = {}): PuertosEscenario => ({
  invocar: vi.fn(async () => [respuesta()]),
  jwtValidador: vi.fn(async () => 'jwt-de-prueba'),
  confirmar: vi.fn(async () => true),
  validarContrato: vi.fn(async () => true),
  ...sobre,
});

type Peticion = Parameters<PuertosEscenario['invocar']>[0];

/** Invocador que anota lo que se le pidió: así el spec afirma sobre la credencial, el JWT y las repeticiones. */
function grabador(responder: (peticion: Peticion) => RespuestaIntegracion[]): { invocar: PuertosEscenario['invocar']; llamadas: Peticion[] } {
  const llamadas: Peticion[] = [];
  return {
    llamadas,
    invocar: async (peticion) => {
      llamadas.push(peticion);
      return responder(peticion);
    },
  };
}

const contexto = (sobre: Partial<ContextoEscenario> = {}): ContextoEscenario => ({
  transporte: 'mcp',
  semilla: 7,
  expedienteDemo: null,
  apiKey: `qtp_${'0'.repeat(64)}`,
  ...sobre,
});

const espera = (sobre: Partial<Espera> = {}): Espera => ({ auditoria_accion: 'mcp.consultar_expediente', ...sobre }) as Espera;

const escenarioDe = (pasos: EscenarioIntegracionV1['pasos']): EscenarioIntegracionV1 => ({
  nombre: 'consultar_expediente',
  descripcion: 'prueba',
  transportes: ['mcp', 'rest'],
  semilla_defecto: 11,
  pasos,
});

const preparacionCtx = (sobre: Partial<ContextoPreparacion> = {}): ContextoPreparacion => ({
  demo: { activo: true, clienteDemo: 'Innti', expedienteDemo: 'QTP-2026-000123', ocultar: [] },
  hayClave: true,
  hayRestringida: true,
  transporte: 'mcp',
  transporteDisponible: true,
  ...sobre,
});

const porNombre = (escenarios: readonly EscenarioIntegracionV1[], nombre: string): EscenarioIntegracionV1 => {
  const encontrado = escenarios.find((e) => e.nombre === nombre);
  if (!encontrado) throw new Error(`sin escenario ${nombre}`);
  return encontrado;
};

describe('catálogo de escenarios', () => {
  it('carga los diez del contrato en el orden del enum, con rate_limit al final', async () => {
    const escenarios = await cargarEscenarios();
    expect(escenarios.map((e) => e.nombre)).toEqual([...ORDEN_ESCENARIOS]);
    expect(ORDEN_ESCENARIOS.at(-1)).toBe('rate_limit');
    for (const escenario of escenarios) {
      expect(escenario.pasos.length).toBeGreaterThan(0);
      for (const paso of escenario.pasos) expect(Object.keys(paso.espera).length).toBeGreaterThan(0);
    }
  });
});

describe('visibilidad por modo demo', () => {
  it('esconde solo los escenarios que usan una herramienta oculta', () => {
    const conRechazo = escenarioDe([
      { id: 'rechazar', tool: 'rechazar', argumentos: {}, escribe: true, espera: { mcp: espera({ auditoria_accion: 'mcp.rechazar' }) } },
    ]);
    const soloLectura = escenarioDe([{ id: 'stats', tool: 'estadisticas', argumentos: {}, escribe: false, espera: { mcp: espera() } }]);
    expect(escenarioVisible(conRechazo, [])).toBe(true);
    expect(escenarioVisible(conRechazo, ['rechazar'])).toBe(false);
    expect(escenarioVisible(soloLectura, ['rechazar'])).toBe(true);
    expect(escenarioVisible(conRechazo, ['rotar_clave'])).toBe(true);
    expect(escenarioVisible(conRechazo)).toBe(true);
  });
});

describe('semilla y variables', () => {
  it('la misma semilla da siempre el mismo expediente inexistente y la misma clave inválida', () => {
    expect(expedienteInexistente(42)).toBe(expedienteInexistente(42));
    expect(expedienteInexistente(42)).toMatch(/^QTP-0000-\d{6}$/);
    expect(expedienteInexistente(42)).not.toBe(expedienteInexistente(43));
    expect(claveInvalida(42)).toBe(claveInvalida(42));
    expect(claveInvalida(42)).toMatch(/^qtp_[0-9a-f]{64}$/);
    expect(claveInvalida(42)).not.toBe(claveInvalida(43));
    const siguiente = generador(1);
    const valor = siguiente();
    expect(valor).toBeGreaterThanOrEqual(0);
    expect(valor).toBeLessThan(1);
  });

  it('el expediente designado entra en las variables y sin él no existe', () => {
    expect(variablesIniciales(1, 'QTP-2026-000001').expediente).toBe('QTP-2026-000001');
    expect(variablesIniciales(1, null).expediente).toBeUndefined();
  });

  it('sustituye las variables y señala la primera que falta', () => {
    const variables = variablesIniciales(1, 'QTP-2026-000001');
    const resuelto = resolverArgumentos({ numero_expediente: '${expediente}', ciudad: 'Bogotá', limite: 20 }, variables);
    expect(resuelto.argumentos).toEqual({ numero_expediente: 'QTP-2026-000001', ciudad: 'Bogotá', limite: 20 });
    expect(resuelto.faltante).toBeNull();

    const sinCodigo = resolverArgumentos({ codigo_confirmado: '${codigo_expediente}', motivo: 'x' }, variables);
    expect(sinCodigo.faltante).toBe('codigo_expediente');
    expect(sinCodigo.argumentos['codigo_confirmado']).toBe('<codigo_expediente>');

    expect(resolverArgumentos({ numero_expediente: '${expediente_inexistente}' }, variables).argumentos['numero_expediente']).toMatch(/^QTP-0000-/);
  });
});

describe('necesita expediente', () => {
  it('marca los escenarios que leen o escriben sobre el designado y ninguno más', async () => {
    const escenarios = await cargarEscenarios();
    const conExpediente = escenarios.filter((e) => necesitaExpediente(e)).map((e) => e.nombre);
    expect(new Set(conExpediente)).toEqual(new Set(['consultar_expediente', 'verificar_integridad', 'decidir_con_validador', 'decision_repetida_idempotente']));
    expect(necesitaExpediente(porNombre(escenarios, 'error_expediente_inexistente'))).toBe(false);
  });
});

describe('preparación declarada', () => {
  it('declara listo un escenario de consulta con el montaje completo', async () => {
    const escenarios = await cargarEscenarios();
    expect(preparacionEscenario(porNombre(escenarios, 'consultar_expediente'), preparacionCtx())).toEqual({ ejecutable: true, codigo: 'ok', motivo: null });
  });

  it('sin expediente designado lo declara no ejecutable y dice dónde corregirlo', async () => {
    const escenarios = await cargarEscenarios();
    const sinDesignado = preparacionCtx({ demo: { activo: true, clienteDemo: 'Innti', expedienteDemo: null, ocultar: [] } });
    const preparacion = preparacionEscenario(porNombre(escenarios, 'consultar_expediente'), sinDesignado);
    expect(preparacion).toMatchObject({ ejecutable: false, codigo: 'sin-expediente' });
    expect(preparacion.motivo).toContain('Administración › Configuraciones');
  });

  it('sin api key no declara ejecutable el escenario que usa la credencial del cliente', async () => {
    const escenarios = await cargarEscenarios();
    const preparacion = preparacionEscenario(porNombre(escenarios, 'estadisticas'), preparacionCtx({ hayClave: false }));
    expect(preparacion).toMatchObject({ ejecutable: false, codigo: 'sin-clave' });
    expect(preparacion.motivo).toContain('Playground');
  });

  it('el escenario de clave inválida corre sin api key: su credencial deriva de la semilla', async () => {
    const escenarios = await cargarEscenarios();
    const preparacion = preparacionEscenario(porNombre(escenarios, 'error_api_key_invalida'), preparacionCtx({ hayClave: false }));
    expect(preparacion).toEqual({ ejecutable: true, codigo: 'ok', motivo: null });
  });

  it('sin la clave sin scope declara que se introduce en el Playground', async () => {
    const escenarios = await cargarEscenarios();
    const preparacion = preparacionEscenario(porNombre(escenarios, 'error_scope_faltante'), preparacionCtx({ hayRestringida: false }));
    expect(preparacion).toMatchObject({ ejecutable: false, codigo: 'sin-restringida' });
    expect(preparacion.motivo).toContain('Playground');
  });

  it('sin transporte disponible lo declara nombrando su etiqueta', async () => {
    const escenarios = await cargarEscenarios();
    const preparacion = preparacionEscenario(porNombre(escenarios, 'consultar_expediente'), preparacionCtx({ transporteDisponible: false }));
    expect(preparacion).toMatchObject({ ejecutable: false, codigo: 'transporte-no-disponible' });
    expect(preparacion.motivo).toContain('MCP (Innti)');
  });

  it('un escenario sin pasos para el transporte elegido declara que no aplica', () => {
    const soloMcp = escenarioDe([{ id: 'consulta', tool: 'consultar_expediente', argumentos: {}, escribe: false, espera: { mcp: espera() } }]);
    const preparacion = preparacionEscenario(soloMcp, preparacionCtx({ transporte: 'rest' }));
    expect(preparacion).toMatchObject({ ejecutable: false, codigo: 'transporte-no-aplica' });
    expect(preparacion.motivo).toContain('REST (SSDD/Dei)');
  });

  it('los escenarios de decisión requieren el validador pero siguen siendo ejecutables', async () => {
    const escenarios = await cargarEscenarios();
    const preparacion = preparacionEscenario(porNombre(escenarios, 'decidir_con_validador'), preparacionCtx());
    expect(preparacion).toMatchObject({ ejecutable: true, codigo: 'requiere-validador' });
    expect(preparacion.motivo).toContain('validador humano');
  });
});

describe('evaluación de un paso', () => {
  it('lee rutas con puntos y distingue ausente de nulo', () => {
    const datos = { cadena: { integra: true }, decision: null };
    expect(valorEnRuta(datos, 'cadena.integra')).toEqual({ existe: true, valor: true });
    expect(valorEnRuta(datos, 'decision')).toEqual({ existe: true, valor: null });
    expect(valorEnRuta(datos, 'cadena.falta')).toEqual({ existe: false, valor: null });
    expect(valorEnRuta(datos, 'decision.accion')).toEqual({ existe: false, valor: null });
    expect(valorEnRuta(null, 'cadena')).toEqual({ existe: false, valor: null });
  });

  it('un resultado exige contrato válido y campos exactos', async () => {
    const conResultado = espera({ resultado: { contrato: 'expediente_integracion.v1', campos: { 'cadena.integra': true } } });
    const valida = async () => true;
    expect(await evaluarResultado(conResultado, respuesta({ datos: { cadena: { integra: true } } }), valida)).toBeNull();
    expect(await evaluarResultado(conResultado, respuesta({ datos: { cadena: { integra: false } } }), valida)).toContain('se esperaba true');
    expect(await evaluarResultado(conResultado, respuesta({ datos: {} }), valida)).toContain('ausente');
    expect(await evaluarResultado(conResultado, respuesta({ datos: {} }), async () => false)).toContain('no cumple expediente_integracion.v1');
    expect(await evaluarResultado(conResultado, respuesta({ codigo: 'expediente_inexistente' }), valida)).toContain('código expediente_inexistente');
    expect(await evaluarResultado(espera(), respuesta(), valida)).toBeNull();
  });

  it('un código esperado admite repeticiones correctas pero no códigos ajenos', async () => {
    const conCodigo = espera({ codigo: 'limite_llamadas' });
    const valida = async () => true;
    expect(await evaluar(conCodigo, [respuesta({ codigo: 'limite_llamadas' }), respuesta()], 'mcp', valida)).toEqual({ cumple: true, motivo: null });
    expect((await evaluar(conCodigo, [respuesta()], 'mcp', valida)).motivo).toContain('llegó ok');
    expect((await evaluar(conCodigo, [respuesta({ codigo: 'limite_llamadas' }), respuesta({ codigo: 'error_interno' })], 'mcp', valida)).motivo).toContain(
      'códigos inesperados: error_interno',
    );
  });

  it('en REST el estado HTTP forma parte de lo esperado; en MCP no', async () => {
    const valida = async () => true;
    const conCodigo = espera({ codigo: 'expediente_inexistente', http_estado: 404 });
    expect((await evaluar(conCodigo, [respuesta({ codigo: 'expediente_inexistente', httpEstado: 500 })], 'rest', valida)).motivo).toContain('HTTP 500');
    expect(await evaluar(conCodigo, [respuesta({ codigo: 'expediente_inexistente', httpEstado: 404 })], 'rest', valida)).toEqual({ cumple: true, motivo: null });
    expect(await evaluar(conCodigo, [respuesta({ codigo: 'expediente_inexistente', httpEstado: 500 })], 'mcp', valida)).toEqual({ cumple: true, motivo: null });

    const conResultado = espera({ resultado: { contrato: 'listado_reportes.v1' }, http_estado: 200 });
    expect((await evaluar(conResultado, [respuesta({ datos: {}, httpEstado: 201 })], 'rest', valida)).motivo).toContain('HTTP 201');
  });
});

describe('ejecución de un escenario', () => {
  it('solo ejecuta los pasos que el transporte declara', async () => {
    const definicion = escenarioDe([
      { id: 'solo_rest', tool: 'estadisticas', argumentos: { origen: 'real' }, escribe: false, espera: { rest: espera({ auditoria_accion: 'integracion.estadisticas_consultadas' }) } },
      { id: 'ambos', tool: 'estadisticas', argumentos: {}, escribe: false, espera: { mcp: espera({ auditoria_accion: 'mcp.estadisticas' }), rest: espera({ auditoria_accion: 'integracion.estadisticas_consultadas' }) } },
    ]);
    const resultados = await ejecutarEscenario(definicion, contexto(), puertos());
    expect(resultados.map((r) => r.paso)).toEqual(['ambos']);
  });

  it('declara anomalía cuando falta una variable y omite cuando no hay clave ni sesión de validador', async () => {
    const sinExpediente = escenarioDe([
      { id: 'consulta', tool: 'consultar_expediente', argumentos: { numero_expediente: '${expediente}' }, escribe: false, espera: { mcp: espera() } },
    ]);
    const [porVariable] = await ejecutarEscenario(sinExpediente, contexto(), puertos());
    expect(porVariable.estado).toBe('fallo');
    expect(porVariable.motivo).toContain('Anomalía');
    expect(porVariable.motivo).toContain('${expediente}');

    const conRestringida = escenarioDe([
      { id: 'sin_scope', tool: 'estadisticas', argumentos: {}, escribe: false, credencial: 'restringida', espera: { mcp: espera({ codigo: 'scope_insuficiente' }) } },
    ]);
    const [porClave] = await ejecutarEscenario(conRestringida, contexto(), puertos());
    expect(porClave.estado).toBe('omitido');
    expect(porClave.motivo).toContain('sin scope');

    const [sinApiKey] = await ejecutarEscenario(escenarioDe([
      { id: 'sin_clave', tool: 'estadisticas', argumentos: {}, escribe: false, espera: { mcp: espera() } },
    ]), contexto({ apiKey: '' }), puertos());
    expect(sinApiKey.motivo).toContain('api key del cliente');

    const decision = escenarioDe([
      { id: 'aprobar', tool: 'aprobar', argumentos: { motivo: 'x'.repeat(12) }, escribe: true, validador: 'sesion', espera: { mcp: espera({ auditoria_accion: 'mcp.aprobar' }) } },
    ]);
    const [sinSesion] = await ejecutarEscenario(decision, contexto({ expedienteDemo: 'QTP-2026-000009' }), puertos({ jwtValidador: async () => null }));
    expect(sinSesion.estado).toBe('omitido');
    expect(sinSesion.motivo).toContain('sesión de validador');
  });

  it('un paso que escribe declara anomalía sin expediente designado y omite explícitamente si se cancela', async () => {
    const definicion = escenarioDe([
      { id: 'aprobar', tool: 'aprobar', argumentos: { numero_expediente: '${expediente}', motivo: 'x'.repeat(12) }, escribe: true, validador: 'sesion', espera: { mcp: espera({ auditoria_accion: 'mcp.aprobar', custodia_evento: 'decision_registrada' }) } },
    ]);
    const [sinDesignado] = await ejecutarEscenario(definicion, contexto(), puertos());
    expect(sinDesignado.estado).toBe('fallo');
    expect(sinDesignado.motivo).toContain('Anomalía');

    const cancelada = grabador(() => [respuesta()]);
    const [cancelado] = await ejecutarEscenario(definicion, contexto({ expedienteDemo: 'QTP-2026-000009' }), puertos({ confirmar: async () => false, invocar: cancelada.invocar }));
    expect(cancelado.estado).toBe('omitido');
    expect(cancelado.motivo).toContain('canceló la confirmación');
    expect(cancelada.llamadas).toHaveLength(0);

    const aceptada = grabador(() => [respuesta({ datos: { accion: 'aprobar' } })]);
    const [hecho] = await ejecutarEscenario(definicion, contexto({ expedienteDemo: 'QTP-2026-000009' }), puertos({ invocar: aceptada.invocar }));
    expect(hecho.estado).toBe('ok');
    expect(hecho.expediente).toBe('QTP-2026-000009');
    expect(hecho.custodiaEvento).toBe('decision_registrada');
    expect(aceptada.llamadas[0].argumentos['numero_expediente']).toBe('QTP-2026-000009');
    expect(aceptada.llamadas[0].jwtValidador).toBe('jwt-de-prueba');
  });

  it('usa la credencial del paso: la inválida es derivada de la semilla y no toca la del cliente', async () => {
    const grabado = grabador(() => [respuesta({ codigo: 'api_key_invalida' })]);
    const definicion = escenarioDe([
      { id: 'clave_mala', tool: 'estadisticas', argumentos: {}, escribe: false, credencial: 'invalida', espera: { mcp: espera({ codigo: 'api_key_invalida' }) } },
    ]);
    const [paso] = await ejecutarEscenario(definicion, contexto({ semilla: 99 }), puertos({ invocar: grabado.invocar }));
    expect(paso.estado).toBe('ok');
    expect(grabado.llamadas[0].apiKey).toBe(claveInvalida(99));
    expect(grabado.llamadas[0].apiKey).not.toBe(contexto().apiKey);
  });

  it('encadena codigo_expediente desde la consulta correcta y lo usa en el paso siguiente', async () => {
    const grabado = grabador((peticion) =>
      peticion.tool === 'consultar_expediente' ? [respuesta({ datos: { clasificacion: { codigo: 'C.02' } } })] : [respuesta({ datos: { accion: 'aprobar' } })],
    );
    const definicion = escenarioDe([
      { id: 'consulta', tool: 'consultar_expediente', argumentos: { numero_expediente: '${expediente}' }, escribe: false, espera: { mcp: espera({ resultado: { contrato: 'expediente_integracion.v1' } }) } },
      { id: 'aprobar', tool: 'aprobar', argumentos: { numero_expediente: '${expediente}', codigo_confirmado: '${codigo_expediente}', motivo: 'x'.repeat(12) }, escribe: true, validador: 'sesion', espera: { mcp: espera({ auditoria_accion: 'mcp.aprobar' }) } },
    ]);
    const resultados = await ejecutarEscenario(definicion, contexto({ expedienteDemo: 'QTP-2026-000009' }), puertos({ invocar: grabado.invocar }));
    expect(resultados.map((r) => r.estado)).toEqual(['ok', 'ok']);
    expect(grabado.llamadas[1].argumentos['codigo_confirmado']).toBe('C.02');
  });

  it('reparte las repeticiones y avisa del progreso paso a paso', async () => {
    const vistos: ResultadoPaso[] = [];
    const grabado = grabador(() => [respuesta({ codigo: 'limite_llamadas' }), respuesta(), respuesta()]);
    const definicion = escenarioDe([
      { id: 'rafaga', tool: 'estadisticas', argumentos: {}, escribe: false, repetir: 3, espera: { mcp: espera({ codigo: 'limite_llamadas' }) } },
    ]);
    const resultados = await ejecutarEscenario(definicion, contexto(), puertos({ invocar: grabado.invocar, alAvanzar: (r) => vistos.push(r) }));
    expect(grabado.llamadas[0].repetir).toBe(3);
    expect(resultados[0].repeticiones).toBe(3);
    expect(vistos).toHaveLength(1);
    expect(resumir(resultados)).toEqual({ total: 1, ok: 1, fallos: 0, omitidos: 0, duracionMs: 5 });
  });

  it('un paso que no cumple lo esperado queda en fallo con su motivo', async () => {
    const definicion = escenarioDe([
      { id: 'consulta', tool: 'consultar_expediente', argumentos: { numero_expediente: 'QTP-2026-000001' }, escribe: false, espera: { mcp: espera({ resultado: { contrato: 'expediente_integracion.v1' } }) } },
    ]);
    const [paso] = await ejecutarEscenario(definicion, contexto(), puertos({ validarContrato: async () => false, invocar: async () => [respuesta({ datos: {} })] }));
    expect(paso.estado).toBe('fallo');
    expect(paso.motivo).toContain('no cumple');
    expect(resumir([paso]).fallos).toBe(1);
  });
});
