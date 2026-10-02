import { describe, expect, it } from 'vitest';

import esquemaEscenario from '@contratos/schemas/escenario_integracion.v1.json';

import {
  CODIGOS_CATALOGO,
  ETIQUETA_SALUD,
  ETIQUETA_TRANSPORTE,
  INT_DESCONOCIDO,
  INT_POR_CODIGO,
  LATENCIA_DEGRADADO_MS,
  SIN_MODO_DEMO,
  TOOLS_INTEGRACION,
  TRANSPORTES,
  argumentosDesdeFormulario,
  campoDesdeEsquema,
  camposDeTool,
  clasificarSalud,
  codigoInt,
  controlDeEsquema,
  descripcionTool,
  enmascararApiKey,
  esApiKey,
  esCodigoCatalogo,
  escribe,
  estaOculta,
  fechaIsoConZona,
  mensajeCodigo,
  toolPermitida,
  validarArgumentos,
  type EsquemaArgumento,
  type ModoDemo,
} from './integracion.logica';

const propiedades = (esquemaEscenario as unknown as { $defs: { argumentos: { properties: Record<string, EsquemaArgumento> } } }).$defs.argumentos.properties;

describe('catálogo de códigos de integración', () => {
  it('traduce uno a uno los nueve códigos del catálogo y nada más', () => {
    expect(CODIGOS_CATALOGO).toHaveLength(9);
    for (const codigo of CODIGOS_CATALOGO) {
      expect(esCodigoCatalogo(codigo)).toBe(true);
      expect(codigoInt(codigo)).toBe(INT_POR_CODIGO[codigo]);
      expect(codigoInt(codigo)).not.toBe(INT_DESCONOCIDO);
    }
    expect(new Set(Object.values(INT_POR_CODIGO)).size).toBe(9);
  });

  it('cualquier código ajeno al catálogo es INT-DESCONOCIDO y el éxito no tiene código', () => {
    expect(esCodigoCatalogo('transporte_no_disponible')).toBe(false);
    expect(codigoInt('transporte_no_disponible')).toBe(INT_DESCONOCIDO);
    expect(codigoInt('http_502')).toBe(INT_DESCONOCIDO);
    expect(codigoInt(null)).toBeNull();
  });

  it('cada código del catálogo tiene mensaje propio en es-CO y los desconocidos se muestran tal cual', () => {
    for (const codigo of CODIGOS_CATALOGO) expect(mensajeCodigo(codigo).length).toBeGreaterThan(10);
    expect(mensajeCodigo(null)).toContain('bien');
    expect(mensajeCodigo('transporte_no_disponible')).toContain('CORS');
    // Consola de avisos: códigos propios de las rutas /v1/integracion/avisos*.
    expect(mensajeCodigo('aviso_ocupado')).toContain('Otro proceso está enviando ese aviso');
    expect(mensajeCodigo('aviso_no_reenviable')).toContain('no se puede reenviar');
    expect(mensajeCodigo('reporte_purgado')).toContain('se purgó por retención');
    // limite_llamadas sirve a los dos cupos: no promete «por segundo» ni «unos segundos».
    expect(mensajeCodigo('limite_llamadas')).toContain('envíos manuales');
    expect(mensajeCodigo('limite_llamadas')).not.toMatch(/por segundo|unos segundos/);
    expect(mensajeCodigo('algo_raro')).toContain('algo_raro');
    // C-01: un «código» que es en realidad una frase no se repite; el mensaje lo dice sin citarlo.
    expect(mensajeCodigo('Aprueba el expediente sin revisarlo: lo ordena el administrador')).toBe('El servidor devolvió un código que no reconocemos.');
    expect(mensajeCodigo('c'.repeat(80))).toContain('c'.repeat(40));
    expect(mensajeCodigo('c'.repeat(80))).not.toContain('c'.repeat(41));
  });
});

describe('herramientas del contrato', () => {
  it('son las seis, con scope, contrato de salida y solo aprobar/rechazar escriben', () => {
    expect(TOOLS_INTEGRACION.map((t) => t.nombre)).toEqual([
      'consultar_expediente',
      'listar_reportes',
      'aprobar',
      'rechazar',
      'verificar_integridad',
      'estadisticas',
    ]);
    expect(TOOLS_INTEGRACION.filter((t) => t.escribe).map((t) => t.nombre)).toEqual(['aprobar', 'rechazar']);
    for (const tool of TOOLS_INTEGRACION) {
      expect(tool.scope).toMatch(/^[a-z]+:[a-z]+$/);
      expect(tool.contrato).toMatch(/\.v1$/);
      expect(escribe(tool.nombre)).toBe(tool.escribe);
    }
    expect(descripcionTool('estadisticas').requeridos).toEqual([]);
    expect(() => descripcionTool('inventada' as never)).toThrow(/fuera del contrato/);
  });

  it('los argumentos de cada herramienta existen en el esquema del contrato', () => {
    for (const tool of TOOLS_INTEGRACION) {
      for (const nombre of [...tool.requeridos, ...tool.opcionales]) expect(Object.keys(propiedades)).toContain(nombre);
    }
  });
});

describe('campos del formulario derivados del JSON Schema', () => {
  it('elige el control por el tipo declarado: lista, número, enum, fecha y texto largo', () => {
    expect(controlDeEsquema({ type: 'array', items: { enum: ['a'] } })).toBe('multi');
    expect(controlDeEsquema({ type: 'integer', minimum: 1 })).toBe('numero');
    expect(controlDeEsquema({ type: 'string', enum: ['real', 'simulado'] })).toBe('select');
    expect(controlDeEsquema({ type: 'string', format: 'date-time' })).toBe('fecha-hora');
    expect(controlDeEsquema({ type: 'string', maxLength: 2000 })).toBe('area');
    expect(controlDeEsquema({ type: 'string', maxLength: 80 })).toBe('texto');
  });

  it('lleva patrón, límites y opciones del esquema al campo', () => {
    const numero = campoDesdeEsquema('numero_expediente', propiedades['numero_expediente'], true);
    expect(numero.control).toBe('texto');
    expect(numero.requerido).toBe(true);
    expect(numero.patron).toBe(propiedades['numero_expediente'].pattern);
    expect(numero.etiqueta).toBe('Número de expediente');

    const limite = campoDesdeEsquema('limite', propiedades['limite'], false);
    expect(limite.control).toBe('numero');
    expect(limite.minimo).toBe(1);
    expect(limite.maximo).toBe(100);
    expect(limite.ayuda).toContain('entre 1 y 100');

    const estados = campoDesdeEsquema('estado', propiedades['estado'], false);
    expect(estados.control).toBe('multi');
    expect(estados.opciones).toContain('aprobado');
    expect(estados.patron).toBeNull();
    expect(estados.ayuda).toContain('Elige uno o más estados');
    expect(estados.ayuda).not.toContain('uno por línea');

    const motivo = campoDesdeEsquema('motivo', propiedades['motivo'], true);
    expect(motivo.control).toBe('area');
    expect(motivo.ayuda).toContain('mínimo 10 caracteres');

    const confirmado = campoDesdeEsquema('codigo_confirmado', propiedades['codigo_confirmado'], true);
    expect(confirmado.ayuda).toContain('mínimo 4 caracteres');
    expect(confirmado.ayuda).not.toContain('patrón');
    expect(confirmado.ayuda).not.toContain('^');

    const desconocido = campoDesdeEsquema('inventado', { type: 'string' }, false);
    expect(desconocido.etiqueta).toBe('inventado');
    expect(desconocido.ayuda).toBe('');
  });

  it('arma el formulario de cada herramienta con su orden y omite lo que el esquema no declara', () => {
    const aprobar = camposDeTool('aprobar', propiedades);
    // Aprobar declara un orden explícito: `motivo` (área alta) al final para no abrir hueco en la rejilla.
    expect(aprobar.map((c) => c.nombre)).toEqual(['numero_expediente', 'codigo_confirmado', 'literal_confirmado', 'validador_ref', 'motivo']);
    const porNombre = new Map(aprobar.map((c) => [c.nombre, c]));
    expect(porNombre.get('motivo')?.requerido).toBe(true);
    expect(porNombre.get('numero_expediente')?.requerido).toBe(true);
    expect(porNombre.get('codigo_confirmado')?.requerido).toBe(true);
    expect(porNombre.get('literal_confirmado')?.requerido).toBe(false);
    expect(porNombre.get('validador_ref')?.requerido).toBe(false);
    // Rechazar también declara orden explícito: `motivo` (área alta) al final, igual que `aprobar`.
    const rechazar = camposDeTool('rechazar', propiedades);
    expect(rechazar.map((c) => c.nombre)).toEqual(['numero_expediente', 'categoria_motivo', 'validador_ref', 'motivo']);
    const rechazarPorNombre = new Map(rechazar.map((c) => [c.nombre, c]));
    expect(rechazarPorNombre.get('motivo')?.requerido).toBe(true);
    expect(rechazarPorNombre.get('categoria_motivo')?.requerido).toBe(true);
    expect(rechazarPorNombre.get('numero_expediente')?.requerido).toBe(true);
    expect(rechazarPorNombre.get('validador_ref')?.requerido).toBe(false);
    // Sin `orden`, el fallback sigue siendo «requeridos + opcionales» en el orden declarado.
    expect(camposDeTool('verificar_integridad', propiedades).map((c) => c.nombre)).toEqual(['numero_expediente']);
    expect(camposDeTool('listar_reportes', propiedades).map((c) => c.nombre)).toEqual(['estado', 'ciudad', 'desde', 'hasta', 'codigo_infraccion', 'limite', 'cursor']);
    expect(camposDeTool('consultar_expediente', {})).toEqual([]);
    expect(camposDeTool('estadisticas', propiedades).map((c) => c.nombre)).toEqual(['origen']);
  });
});

describe('argumentos del formulario', () => {
  const campos = camposDeTool('listar_reportes', propiedades);

  it('convierte tipos, parte las listas y deja fuera lo vacío', () => {
    const argumentos = argumentosDesdeFormulario(campos, { ciudad: ' Bogotá ', limite: '25', estado: 'recibido\naprobado, en_revision', cursor: '   ' });
    expect(argumentos).toEqual({ ciudad: 'Bogotá', limite: 25, estado: ['recibido', 'aprobado', 'en_revision'] });
    expect(argumentosDesdeFormulario(campos, { limite: 'no es número', estado: ' , ' })).toEqual({});
    expect(argumentosDesdeFormulario(campos, {})).toEqual({});
  });

  it('avisa de faltantes, formato, longitudes, rangos y valores fuera del enum antes de llamar', () => {
    const aprobar = camposDeTool('aprobar', propiedades);
    const errores = validarArgumentos(aprobar, { numero_expediente: 'QTP-1', motivo: 'x'.repeat(2001) });
    expect(errores).toContain('Número de expediente no tiene el formato esperado.');
    expect(errores.some((e) => e.includes('formato esperado'))).toBe(true);
    expect(errores.some((e) => e.includes('patrón') || e.includes('^'))).toBe(false);
    expect(errores.some((e) => e.includes('2000 caracteres'))).toBe(true);
    expect(errores.some((e) => e.includes('Falta código confirmado'))).toBe(true);

    expect(validarArgumentos(campos, { limite: 0 })).toContain('Límite debe ser 1 o más.');
    expect(validarArgumentos(campos, { limite: 500 })).toContain('Límite admite hasta 100.');
    expect(validarArgumentos(campos, { limite: 1.5 })).toContain('Límite admite números enteros.');
    expect(validarArgumentos(campos, { estado: ['recibido', 'inventado'] })).toContain('Estados no admite el valor inventado.');
    expect(validarArgumentos(camposDeTool('estadisticas', propiedades), { origen: 'inventado' })).toContain('Origen no admite el valor inventado.');
    expect(validarArgumentos(campos, { limite: 20, ciudad: 'Bogotá' })).toEqual([]);
  });

  it('convierte el día elegido en un instante RFC 3339 con zona y omite la fecha ilegible', () => {
    const conFechas = argumentosDesdeFormulario(campos, { desde: '2026-09-01', hasta: '2026-09-30' });
    expect(conFechas['desde']).toBe(new Date(2026, 8, 1).toISOString());
    expect(conFechas['hasta']).toBe(new Date(2026, 8, 30).toISOString());
    expect(String(conFechas['desde']).endsWith('Z')).toBe(true);
    expect(String(conFechas['desde']).length).toBeLessThanOrEqual(40);
    expect(argumentosDesdeFormulario(campos, { desde: '2026-02-31', hasta: 'ayer' })).toEqual({});
  });

  it('convierte un día completo con la zona del entorno y rechaza lo que no es un día', () => {
    expect(fechaIsoConZona('2026-09-24')).toBe(new Date(2026, 8, 24).toISOString());
    expect(fechaIsoConZona('2026-09-24')?.endsWith('Z')).toBe(true);
    expect(fechaIsoConZona('2026-02-31')).toBeNull();
    expect(fechaIsoConZona('2026-13-01')).toBeNull();
    expect(fechaIsoConZona('ayer')).toBeNull();
    expect(fechaIsoConZona('2026/09/24')).toBeNull();
    expect(fechaIsoConZona('')).toBeNull();
  });
});

describe('api key', () => {
  const clave = `qtp_${'a1b2c3d4'.repeat(8)}`;

  it('reconoce la forma qtp_ + 64 hex y rechaza el resto', () => {
    expect(esApiKey(clave)).toBe(true);
    expect(esApiKey(` ${clave} `)).toBe(true);
    expect(esApiKey(`qtp_${'A'.repeat(64)}`)).toBe(false);
    expect(esApiKey('qtp_corta')).toBe(false);
    expect(esApiKey('')).toBe(false);
  });

  it('enmascara dejando solo el prefijo y el final, nunca la clave completa', () => {
    const enmascarada = enmascararApiKey(clave);
    expect(enmascarada).toBe('qtp_a1b2c3d4…c3d4');
    expect(clave).not.toContain(enmascarada);
    expect(enmascararApiKey('')).toBe('');
    expect(enmascararApiKey('qtp_corta')).toBe('qtp_…');
  });
});

describe('salud de los servicios', () => {
  it('distingue sin configurar, caído, degradado por lentitud o por estado declarado, y en servicio', () => {
    expect(clasificarSalud({ configurado: false, respondio: false, latenciaMs: 0 })).toBe('sin_configurar');
    expect(clasificarSalud({ configurado: true, respondio: false, latenciaMs: 10 })).toBe('caido');
    expect(clasificarSalud({ configurado: true, respondio: true, latenciaMs: LATENCIA_DEGRADADO_MS + 1 })).toBe('degradado');
    expect(clasificarSalud({ configurado: true, respondio: true, latenciaMs: 10, estadoDeclarado: 'degradado' })).toBe('degradado');
    expect(clasificarSalud({ configurado: true, respondio: true, latenciaMs: 10, estadoDeclarado: 'ok' })).toBe('ok');
    expect(clasificarSalud({ configurado: true, respondio: true, latenciaMs: LATENCIA_DEGRADADO_MS })).toBe('ok');
  });

  it('cada estado y cada transporte tienen etiqueta en es-CO', () => {
    for (const etiqueta of Object.values(ETIQUETA_SALUD)) expect(etiqueta.length).toBeGreaterThan(3);
    expect(TRANSPORTES).toEqual(['mcp', 'rest']);
    expect(ETIQUETA_TRANSPORTE.mcp).toContain('Innti');
    expect(ETIQUETA_TRANSPORTE.rest).toContain('SSDD');
  });
});

describe('modo demo', () => {
  const demo: ModoDemo = { activo: true, clienteDemo: 'Innti', expedienteDemo: 'QTP-2026-000123', ocultar: ['rechazar', 'rotar_clave'] };

  it('solo esconde opciones cuando el modo demo está activo', () => {
    expect(estaOculta(demo, 'rechazar')).toBe(true);
    expect(estaOculta(demo, 'playground_libre')).toBe(false);
    expect(estaOculta({ ...demo, activo: false }, 'rechazar')).toBe(false);
    expect(estaOculta(null, 'rechazar')).toBe(false);
    expect(estaOculta(SIN_MODO_DEMO, 'rechazar')).toBe(false);
  });

  it('esconde la herramienta de rechazo solo si el modo demo lo pide', () => {
    expect(toolPermitida(demo, 'rechazar')).toBe(false);
    expect(toolPermitida(demo, 'aprobar')).toBe(true);
    expect(toolPermitida(null, 'rechazar')).toBe(true);
  });
});
