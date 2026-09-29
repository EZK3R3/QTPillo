import TABLA_DOMINIO from '../../../../../../packages/dominio/tests/fixtures/privacidad_casos.json';

import {
  HERRAMIENTAS,
  MAXIMO_BYTES_CONSULTA,
  MAXIMO_LINEA_SSE,
  MAXIMO_TEXTO_RESPUESTA,
  MapaPlacas,
  ParserSse,
  TEXTO_HERRAMIENTA,
  acotarResultado,
  anuncioDeRespuesta,
  aplicarEvento,
  bytesJson,
  construirConsulta,
  destinoDeRuta,
  esEventoAsistente,
  esLlamada,
  esNombreHerramienta,
  esRutaInterna,
  existeEnBackoffice,
  herramientasDeclaradas,
  interpretarEvento,
  mensajeDeError,
  mensajeRespuesta,
  normalizarPlacaTexto,
  notaDeOcultacion,
  ocultarDatosPersonales,
  ocultarEnValor,
  politicaDeRespuesta,
  recortarHistorial,
  respuestaVacia,
  rutaDeContexto,
  segundosDeEspera,
  sugerenciasIniciales,
  textoPlanoDeMarkdown,
  type EventoAsistente,
  type MensajeAsistente,
} from './asistente.logica';

const CONTEXTO = { superficie: 'portal' as const, ruta: '/', herramientas: [...HERRAMIENTAS] };
const MOTOR = { modelo: 'innti-dev', degradado: false, audiencia: 'publico' as const, prompt_version: 'a1b2c3d4e5f6' };
const FIN: EventoAsistente = { tipo: 'fin', motivo: 'completo', enlaces: [{ ruta: '/verificar', etiqueta: 'Verificar un expediente' }], sugerencias: ['¿Y después?'], fuentes: [{ id: 'guia.pasos', titulo: 'Guía de uso' }], motor: MOTOR };
const codificar = (texto: string) => new TextEncoder().encode(texto);

describe('herramientas declaradas por el build (DD-10)', () => {
  it('portal y todo: las cuatro; backoffice: solo la verificación pública', () => {
    expect(herramientasDeclaradas(true)).toEqual(['consultar_infracciones', 'consultar_pico_y_placa', 'verificar_expediente', 'consultar_cifras_publicas']);
    expect(herramientasDeclaradas(false)).toEqual(['verificar_expediente']);
  });

  it('cada herramienta tiene su texto humano; pico y placa dice que la placa no sale del teléfono', () => {
    expect(Object.keys(TEXTO_HERRAMIENTA).sort()).toEqual([...HERRAMIENTAS].sort());
    expect(TEXTO_HERRAMIENTA.consultar_pico_y_placa).toBe('Calculando pico y placa en tu teléfono. Tu placa no sale de él.');
    expect(TEXTO_HERRAMIENTA.consultar_infracciones).toBe('Consultando el catálogo de infracciones…');
    expect(TEXTO_HERRAMIENTA.verificar_expediente).toBe('Consultando la verificación pública…');
  });
});

describe('ParserSse (AC-04.1)', () => {
  it('reensambla eventos partidos en trozos arbitrarios, incluido un carácter UTF-8 partido', () => {
    const flujo = codificar('data: {"tipo":"texto","texto":"Pico y placa en Medellín"}\n\ndata: {"tipo":"texto","texto":"ñ"}\n\n');
    const eventos: string[] = [];
    const parser = new ParserSse();
    // Trozos de 3 bytes: la «í» y la «ñ» (2 bytes cada una) quedan partidas.
    for (let i = 0; i < flujo.length; i += 3) eventos.push(...parser.alimentar(flujo.slice(i, i + 3)));
    eventos.push(...parser.terminar());
    expect(eventos).toEqual(['{"tipo":"texto","texto":"Pico y placa en Medellín"}', '{"tipo":"texto","texto":"ñ"}']);
  });

  it('acepta \\r\\n aunque llegue partido, ignora comentarios y campos ajenos y une varias líneas data', () => {
    const parser = new ParserSse();
    expect(parser.alimentar(': comentario\r\nevent: mensaje\r\nid: 7\r\ndata: uno\r')).toEqual([]);
    expect(parser.alimentar('\ndata:dos\r\ndata\r\n\r\n')).toEqual(['uno\ndos\n']);
    expect(parser.alimentar('retry: 10\n\n')).toEqual([]);
  });

  it('una línea vacía sin datos no produce evento; terminar entrega el último aunque falte la línea vacía', () => {
    const parser = new ParserSse();
    expect(parser.alimentar('\n\ndata: {"a":1}')).toEqual([]);
    expect(parser.terminar()).toEqual(['{"a":1}']);
    expect(new ParserSse().terminar()).toEqual([]);
  });

  it('una línea sin fin más larga que el tope es un error', () => {
    expect(() => new ParserSse().alimentar(`data: ${'x'.repeat(MAXIMO_LINEA_SSE + 1)}`)).toThrow('sse_linea_demasiado_larga');
  });
});

describe('forma de los eventos (asistente_evento.v1, fallo cerrado)', () => {
  const llamada = { id: 'call_1', nombre: 'consultar_pico_y_placa', argumentos: { ciudad: 'Medellín', placa: '[PLACA_1]', digito: 3, todo: true } };

  it('acepta los cuatro tipos con sus campos', () => {
    expect(interpretarEvento('{"tipo":"texto","texto":"Hola"}')).toEqual({ tipo: 'texto', texto: 'Hola' });
    expect(esEventoAsistente({ tipo: 'herramientas', llamadas: [llamada] })).toBe(true);
    expect(esEventoAsistente(FIN)).toBe(true);
    expect(esEventoAsistente({ ...FIN, motor: { ...MOTOR, modelo: null, degradado: true } })).toBe(true);
    expect(esEventoAsistente({ tipo: 'error', code: 'motor_interrumpido' })).toBe(true);
    expect(esEventoAsistente({ tipo: 'error', code: 'motor_interrumpido', detail: 'Se cortó' })).toBe(true);
  });

  it('rechaza JSON roto, tipos desconocidos, campos de otro tipo y valores fuera de rango', () => {
    for (const malo of [
      'no es json',
      '[]',
      'null',
      '{"tipo":"otro"}',
      '{"tipo":"texto","texto":""}',
      '{"tipo":"texto","texto":"a","motivo":"completo"}',
      JSON.stringify({ tipo: 'texto', texto: 'x'.repeat(2001) }),
      '{"tipo":"herramientas","llamadas":[]}',
      JSON.stringify({ tipo: 'herramientas', llamadas: [{ ...llamada, id: 'con espacio' }] }),
      JSON.stringify({ tipo: 'herramientas', llamadas: [{ ...llamada, nombre: 'borrar_todo' }] }),
      JSON.stringify({ tipo: 'herramientas', llamadas: [{ ...llamada, argumentos: { ciudad: { anidado: 1 } } }] }),
      JSON.stringify({ tipo: 'herramientas', llamadas: [{ ...llamada, argumentos: { ciudad: 'x'.repeat(61) } }] }),
      JSON.stringify({ tipo: 'herramientas', llamadas: [{ ...llamada, argumentos: { digito: 1.5 } }] }),
      JSON.stringify({ tipo: 'herramientas', llamadas: [{ ...llamada, extra: 1 }] }),
      JSON.stringify({ ...FIN, motivo: 'otro' }),
      JSON.stringify({ ...FIN, enlaces: [{ ruta: 'https://evil.test', etiqueta: 'x' }] }),
      JSON.stringify({ ...FIN, enlaces: [{ ruta: '/a', etiqueta: '' }] }),
      JSON.stringify({ ...FIN, sugerencias: ['x'.repeat(121)] }),
      JSON.stringify({ ...FIN, fuentes: [{ id: 'MAYUS', titulo: 'x' }] }),
      JSON.stringify({ ...FIN, fuentes: [{ id: 'guia', titulo: 'x', extra: 1 }] }),
      JSON.stringify({ ...FIN, motor: { ...MOTOR, prompt_version: 'corto' } }),
      JSON.stringify({ ...FIN, motor: { ...MOTOR, audiencia: 'root' } }),
      JSON.stringify({ ...FIN, motor: null }),
      JSON.stringify({ ...FIN, texto: 'a' }),
      '{"tipo":"error","code":"X"}',
      '{"tipo":"error","code":"motor_interrumpido","detail":""}',
    ]) {
      expect(interpretarEvento(malo), malo.slice(0, 80)).toBeNull();
    }
  });

  it('esLlamada y esNombreHerramienta', () => {
    expect(esLlamada(llamada)).toBe(true);
    expect(esLlamada({ ...llamada, argumentos: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`a${i}`, i])) })).toBe(false);
    expect(esLlamada(null)).toBe(false);
    expect(esNombreHerramienta('verificar_expediente')).toBe(true);
    expect(esNombreHerramienta(3)).toBe(false);
  });
});

describe('ocultación de datos personales (AS-R09, AC-09.1: tabla compartida con el dominio)', () => {
  /** Conteos con los nombres del dominio (`correo`, `telefono`, `documento`, `placa`), sin los ceros. */
  const comoDominio = (c: ReturnType<typeof ocultarDatosPersonales>['conteos']) =>
    Object.fromEntries(
      Object.entries({ correo: c.correos, telefono: c.telefonos, documento: c.documentos, placa: c.placas }).filter(([, n]) => n > 0),
    );

  it.each(TABLA_DOMINIO.casos)('tabla del dominio: $entrada', ({ entrada, salida, conteos }) => {
    const oculto = ocultarDatosPersonales(entrada);
    expect(oculto.texto).toBe(salida);
    expect(comoDominio(oculto.conteos)).toEqual(conteos);
    // Idempotente sobre su propia salida, como en el dominio.
    expect(ocultarDatosPersonales(salida).texto).toBe(salida);
  });

  /** Casos propios de la web, con el mismo resultado que daría el dominio. */
  const CASOS: readonly (readonly [string, string])[] = [
    ['Mi placa es ABC123 y la de mi hermano abc-124', 'Mi placa es [PLACA] y la de mi hermano [PLACA]'],
    ['Placa ABC 123 en la esquina', 'Placa [PLACA] en la esquina'],
    ['La moto XYZ12D y la moto xyz12d', 'La moto [PLACA] y la moto [PLACA]'],
    ['Mi número es +57 3001234567 o 573209876543', 'Mi número es [telefono] o [telefono]'],
    ['CC 79123456 o 1.020.345.678', 'CC [documento] o [documento]'],
    ['La multa es de $ 1.423.500 o $1423500', 'La multa es de $ 1.423.500 o $1423500'],
    ['Pasó del 123 al 456 en la calle 45', 'Pasó del 123 al 456 en la calle 45'],
    ['Ya tengo [PLACA_2] y [correo] escritos', 'Ya tengo [PLACA_2] y [correo] escritos'],
    ['abc123def no es una placa', 'abc123def no es una placa'],
    ['sin \u0000 nulos ni \uE000 reservas QTP-2026-000001', 'sin  nulos ni  reservas QTP-2026-000001'],
  ];

  it.each(CASOS)('%s', (entrada, salida) => {
    expect(ocultarDatosPersonales(entrada).texto).toBe(salida);
  });

  it('cuenta lo ocultado por clase y arma la nota de la burbuja', () => {
    const { conteos } = ocultarDatosPersonales('ABC123 a@b.co 3001234567 79123456 1.020.345');
    expect(conteos).toEqual({ placas: 1, correos: 1, telefonos: 1, documentos: 2 });
    expect(notaDeOcultacion(conteos)).toBe('Enviamos tu mensaje sin tu placa.');
    expect(notaDeOcultacion({ placas: 0, correos: 1, telefonos: 0, documentos: 0 })).toBe('Enviamos tu mensaje sin tus datos personales.');
    expect(notaDeOcultacion({ placas: 0, correos: 0, telefonos: 0, documentos: 0 })).toBeNull();
  });

  it('con mapa: [PLACA_n] recuperable solo en el dispositivo; la misma placa, el mismo marcador (AS-R08)', () => {
    const placas = new MapaPlacas();
    expect(ocultarDatosPersonales('¿Mi placa ABC123 tiene pico y placa hoy en Medellín?', placas).texto).toBe(
      '¿Mi placa [PLACA_1] tiene pico y placa hoy en Medellín?',
    );
    expect(ocultarDatosPersonales('abc-123 y DEF 456', placas).texto).toBe('[PLACA_1] y [PLACA_2]');
    expect(placas.resolver('[PLACA_1]')).toBe('ABC123');
    expect(placas.resolver('[PLACA_2]')).toBe('DEF456');
    expect(placas.resolver('[PLACA_3]')).toBeNull();
    expect(placas.tamano).toBe(2);
    // Tras la palabra placa, con espacio y en minúsculas; la moto con guion es la misma placa.
    const contexto = ocultarDatosPersonales('Placa número abc 12d y la moto ABC-12D; los 123 reportes', placas);
    expect(contexto.texto).toBe('Placa número [PLACA_3] y la moto [PLACA_3]; los 123 reportes');
    expect(contexto.conteos.placas).toBe(2);
    expect(placas.resolver('[PLACA_3]')).toBe('ABC12D');
    placas.limpiar();
    expect(placas.resolver('[PLACA_1]')).toBeNull();
  });

  it('sin mapa, la placa en contexto queda como [PLACA]; sin la palabra placa, «abc 123» en minúsculas no se toca', () => {
    expect(ocultarDatosPersonales('Mi placa: xyz 45f').texto).toBe('Mi placa: [PLACA]');
    expect(ocultarDatosPersonales('la moto con abc 123 cc').texto).toBe('la moto con abc 123 cc');
  });

  it('pasadas nueve placas, el resto queda como [PLACA] sin recuperarse', () => {
    const placas = new MapaPlacas();
    const texto = Array.from({ length: 10 }, (_, i) => `AAA${String(100 + i)}`).join(' ');
    const salida = ocultarDatosPersonales(texto, placas).texto.split(' ');
    expect(salida.slice(0, 9)).toEqual(Array.from({ length: 9 }, (_, i) => `[PLACA_${i + 1}]`));
    expect(salida[9]).toBe('[PLACA]');
    expect(normalizarPlacaTexto('abc-12d')).toBe('ABC12D');
  });

  it('ocultarEnValor recorre objetos y listas y deja números y booleanos', () => {
    expect(ocultarEnValor({ a: 'correo x@y.co', b: [1, 'ABC123', true, null], c: { d: '3001234567' } })).toEqual({
      a: 'correo [correo]',
      b: [1, '[PLACA]', true, null],
      c: { d: '[telefono]' },
    });
  });
});

describe('consulta: contexto, historial y tamaños', () => {
  it('rutaDeContexto deja solo el camino con los caracteres del contrato', () => {
    expect(rutaDeContexto('/verificar/QTP-2026-000342?x=1#y')).toBe('/verificar/QTP-2026-000342');
    expect(rutaDeContexto('/infracciones/pico%20y')).toBe('/infracciones/pico20y');
    expect(rutaDeContexto('')).toBe('/');
    expect(rutaDeContexto('sin-barra')).toBe('/sin-barra');
    expect(rutaDeContexto(`/${'a'.repeat(200)}`)).toHaveLength(121);
  });

  it('construirConsulta arma el cuerpo con el contexto', () => {
    const historial: MensajeAsistente[] = [{ rol: 'usuario', texto: 'Hola' }];
    expect(construirConsulta(historial, CONTEXTO)).toEqual({ mensajes: historial, contexto: CONTEXTO });
  });

  it('recorta por preguntas completas: nunca empieza por una respuesta o un resultado y conserva la última pregunta', () => {
    const turno = (n: number): MensajeAsistente[] => [
      { rol: 'usuario', texto: `Pregunta ${n}` },
      { rol: 'asistente', texto: '', llamadas: [{ id: `c${n}`, nombre: 'verificar_expediente', argumentos: { numero: 'QTP-2026-000001' } }] },
      { rol: 'herramienta', llamada_id: `c${n}`, nombre: 'verificar_expediente', resultado: { encontrado: true } },
      { rol: 'asistente', texto: `Respuesta ${n}` },
    ];
    const historial = [1, 2, 3, 4, 5, 6, 7].flatMap(turno);
    expect(historial).toHaveLength(28);
    const recortado = recortarHistorial(historial, CONTEXTO);
    expect(recortado).toHaveLength(24);
    expect(recortado[0]).toEqual({ rol: 'usuario', texto: 'Pregunta 2' });
    expect(recortarHistorial(historial, CONTEXTO, 10)[0]).toEqual({ rol: 'usuario', texto: 'Pregunta 6' });
  });

  it('recorta por bytes: queda por debajo de 48 KiB', () => {
    const largo = 'x'.repeat(1000);
    const historial: MensajeAsistente[] = Array.from({ length: 12 }, (_, i) => [
      { rol: 'usuario' as const, texto: largo },
      { rol: 'herramienta' as const, llamada_id: `c${i}`, nombre: 'consultar_cifras_publicas' as const, resultado: { dato: 'y'.repeat(4000) } },
    ]).flat();
    const recortado = recortarHistorial(historial, CONTEXTO);
    expect(bytesJson({ mensajes: recortado, contexto: CONTEXTO })).toBeLessThan(MAXIMO_BYTES_CONSULTA);
    expect(recortado[0]?.rol).toBe('usuario');
    expect(recortado.at(-1)).toEqual(historial.at(-1));
  });

  it('una sola pregunta que no cabe se conserva (la API responde 413 si hace falta); nunca más de 24 mensajes', () => {
    const unico: MensajeAsistente[] = [{ rol: 'usuario', texto: 'x' }];
    expect(recortarHistorial(unico, CONTEXTO, 24, 10)).toEqual(unico);
    const sinPreguntas: MensajeAsistente[] = Array.from({ length: 30 }, () => ({ rol: 'asistente' as const, texto: 'a' }));
    expect(recortarHistorial(sinPreguntas, CONTEXTO)).toHaveLength(24);
  });

  it('mensajeRespuesta acota el texto y solo lleva llamadas si las hubo', () => {
    expect(mensajeRespuesta('Hola')).toEqual({ rol: 'asistente', texto: 'Hola' });
    const llamadas = [{ id: 'c1', nombre: 'consultar_cifras_publicas' as const, argumentos: {} }];
    expect(mensajeRespuesta('', llamadas)).toEqual({ rol: 'asistente', texto: '', llamadas });
    expect((mensajeRespuesta('x'.repeat(3000)) as { texto: string }).texto).toHaveLength(MAXIMO_TEXTO_RESPUESTA);
  });

  it('acotarResultado recorta la lista más grande hasta caber en 4 KiB; sin listas, avisa', () => {
    const pequeno = { disponible: true, n: 1 };
    expect(acotarResultado(pequeno)).toEqual(pequeno);
    const grande = { disponible: true, infracciones: Array.from({ length: 200 }, (_, i) => ({ codigo: `C.${i}`, descripcion: 'd'.repeat(40) })), otra: [1] };
    const acotado = acotarResultado(grande);
    expect(bytesJson(acotado)).toBeLessThanOrEqual(4096);
    expect(acotado['recortado']).toBe(true);
    expect(acotado['otra']).toEqual([1]);
    expect((acotado['infracciones'] as unknown[]).length).toBeGreaterThan(10);
    expect(grande.infracciones).toHaveLength(200);
    expect(acotarResultado({ texto: 'x'.repeat(5000) })).toEqual({ disponible: false, motivo: 'resultado_demasiado_grande' });
  });
});

describe('enlaces de las respuestas (AS-R05)', () => {
  it('esRutaInterna: una sola barra inicial, sin . ni .., con los caracteres del contrato', () => {
    expect(esRutaInterna('/verificar/QTP-2026-000342')).toBe(true);
    for (const mala of ['//evil.test', '/a/../b', '/./a', 'https://evil.test', 'javascript:alert(1)', '/a b', '']) expect(esRutaInterna(mala), mala).toBe(false);
  });

  it('existeEnBackoffice: backoffice, entrar y verificar', () => {
    expect(['/backoffice', '/backoffice/metricas', '/entrar', '/verificar', '/verificar/QTP-2026-000001'].every(existeEnBackoffice)).toBe(true);
    expect(['/', '/reportar', '/backofficex', '/infracciones'].some(existeEnBackoffice)).toBe(false);
  });

  it('destinoDeRuta: router en portal y todo; en backoffice, una ruta ciudadana abre el portal o no se enlaza (AC-05.3)', () => {
    expect(destinoDeRuta('/infracciones', 'portal', '')).toEqual({ tipo: 'ruta', ruta: '/infracciones' });
    expect(destinoDeRuta('/backoffice', 'todo', '')).toEqual({ tipo: 'ruta', ruta: '/backoffice' });
    expect(destinoDeRuta('/backoffice/mapa', 'backoffice', 'https://app.qtpillo.com')).toEqual({ tipo: 'ruta', ruta: '/backoffice/mapa' });
    expect(destinoDeRuta('/infracciones', 'backoffice', 'https://app.qtpillo.com/ ')).toEqual({ tipo: 'enlace', href: 'https://app.qtpillo.com/infracciones' });
    expect(destinoDeRuta('/infracciones', 'backoffice', '')).toBeNull();
    expect(destinoDeRuta('/infracciones', 'backoffice', 'ftp://portal')).toBeNull();
    expect(destinoDeRuta('https://evil.test', 'portal', '')).toBeNull();
  });

  it('politicaDeRespuesta: solo las rutas de fin.enlaces y /verificar/QTP-…; nada externo (AC-05.1)', () => {
    const politica = politicaDeRespuesta(['/como-funciona'], 'portal', '');
    expect(politica('/como-funciona')).toEqual({ tipo: 'ruta', ruta: '/como-funciona' });
    expect(politica('/verificar/QTP-2026-000342')).toEqual({ tipo: 'ruta', ruta: '/verificar/QTP-2026-000342' });
    expect(politica('/backoffice')).toBeNull();
    expect(politica('https://evil.test')).toBeNull();
    expect(politica('/verificar/QTP-26-1')).toBeNull();
  });
});

describe('textos de la interfaz', () => {
  it('sugerencias iniciales por pantalla y del personal (AC-06.1: misma entrada, mismas sugerencias)', () => {
    expect(sugerenciasIniciales('/', false)).toEqual(['¿Cómo reporto una infracción?', '¿Qué pasa después de enviar mi reporte?', '¿Tengo pico y placa hoy?']);
    expect(sugerenciasIniciales('/infracciones/pico-y-placa', false)[0]).toBe('¿Tengo pico y placa hoy en Bogotá?');
    expect(sugerenciasIniciales('/infracciones/transparencia', false)[1]).toBe('¿Qué infracción es no usar casco en moto?');
    expect(sugerenciasIniciales('/verificar/QTP-2026-000001', false)[0]).toBe('¿Cómo verifico un expediente?');
    expect(sugerenciasIniciales('/mis-reportes', false)[2]).toBe('¿QTPillo pone la multa?');
    expect(sugerenciasIniciales('/privacidad/politica', false)[2]).toBe('¿Se guarda esta conversación?');
    expect(sugerenciasIniciales('/transparencia', false)[0]).toBe('¿Cuántos reportes se han aprobado?');
    expect(sugerenciasIniciales('/como-funciona', false)[0]).toBe('¿Cuáles son los pasos para reportar?');
    expect(sugerenciasIniciales('/accesibilidad', false)).toEqual(sugerenciasIniciales('/', false));
    expect(sugerenciasIniciales('/backoffice', true)[0]).toBe('¿Qué reviso antes de aprobar un reporte?');
    expect(sugerenciasIniciales('/', false)).toBe(sugerenciasIniciales('/', false));
  });

  it('las sugerencias ciudadanas no usan vocabulario del motor', () => {
    const todas = ['/', '/infracciones', '/infracciones/pico-y-placa', '/verificar', '/mis-reportes', '/privacidad', '/transparencia', '/como-funciona']
      .flatMap((r) => sugerenciasIniciales(r, false))
      .join(' ');
    expect(todas).not.toMatch(/\b(score|puntaje|umbral|confianza|señal)/iu);
  });

  it('textoPlanoDeMarkdown quita marcas, viñetas, números y destinos', () => {
    expect(textoPlanoDeMarkdown('## Título\r\n\r\n**Hoy** tienes pico y placa.\n- Uno\n2. Dos\nVe a [Verificar](/verificar).')).toBe(
      'Título\nHoy tienes pico y placa.\nUno\nDos\nVe a Verificar.',
    );
  });

  it('mensajeDeError: mensaje humano, código corto y si se puede reintentar', () => {
    expect(mensajeDeError('limite_asistente', 429, 42)).toEqual({ mensaje: 'Hiciste muchas preguntas seguidas. Intenta de nuevo en 42 segundos.', codigo: 'ASI-LIMITE', reintentable: false });
    expect(mensajeDeError('http_429', 429, 1).mensaje).toBe('Hiciste muchas preguntas seguidas. Intenta de nuevo en 1 segundo.');
    expect(mensajeDeError('limite_asistente', 429, null).mensaje).toBe('Hiciste muchas preguntas seguidas. Intenta de nuevo en un momento.');
    expect(mensajeDeError('asistente_ocupado', 503).codigo).toBe('ASI-OCUPADO');
    expect(mensajeDeError('sin_red').codigo).toBe('ASI-RED');
    expect(mensajeDeError('red').codigo).toBe('ASI-CONEXION');
    expect(mensajeDeError('sin_respuesta').codigo).toBe('ASI-TIEMPO');
    expect(mensajeDeError('motor_interrumpido')).toMatchObject({ codigo: 'ASI-CORTE', reintentable: true });
    expect(mensajeDeError('respuesta_incompleta').codigo).toBe('ASI-CORTE');
    expect(mensajeDeError('respuesta_invalida').codigo).toBe('ASI-FORMA');
    expect(mensajeDeError('demasiadas_rondas')).toMatchObject({ codigo: 'ASI-RONDAS', reintentable: false });
    expect(mensajeDeError('cuerpo_demasiado_grande', 413)).toMatchObject({ codigo: 'ASI-TAMANO', reintentable: false });
    expect(mensajeDeError('contrato_invalido', 422).codigo).toBe('ASI-SOLICITUD');
    expect(mensajeDeError('http_400', 400).codigo).toBe('ASI-SOLICITUD');
    expect(mensajeDeError('asistente_no_configurado').codigo).toBe('ASI-NO-CONFIG');
    expect(mensajeDeError('error_interno', 500)).toMatchObject({ codigo: 'ASI-SRV', reintentable: true });
  });

  it('segundosDeEspera lee Retry-After en segundos', () => {
    expect(segundosDeEspera(' 30 ')).toBe(30);
    expect(segundosDeEspera(null)).toBeNull();
    expect(segundosDeEspera('Wed, 21 Oct 2026 07:28:00 GMT')).toBeNull();
  });
});

describe('estado de la respuesta', () => {
  it('texto se acumula, fin cierra con enlaces, fuentes, sugerencias y guía sin IA; herramientas no la cambia', () => {
    let r = respuestaVacia(1);
    expect(r.estado).toBe('esperando');
    r = aplicarEvento(r, { tipo: 'texto', texto: 'Hola, ' });
    r = aplicarEvento(r, { tipo: 'texto', texto: 'te ayudo.' });
    expect(r).toMatchObject({ texto: 'Hola, te ayudo.', estado: 'transmitiendo' });
    expect(aplicarEvento(r, { tipo: 'herramientas', llamadas: [{ id: 'c', nombre: 'consultar_cifras_publicas', argumentos: {} }] })).toBe(r);
    expect(aplicarEvento(r, { ...FIN, motivo: 'herramientas' })).toBe(r);
    const final = aplicarEvento(r, FIN);
    expect(final).toMatchObject({ estado: 'completa', enlaces: FIN.enlaces, fuentes: FIN.fuentes, sugerencias: FIN.sugerencias, degradado: false });
    expect(aplicarEvento(r, { ...FIN, motivo: 'degradado', motor: { ...MOTOR, modelo: null, degradado: true } }).degradado).toBe(true);
    expect(aplicarEvento(r, { tipo: 'fin' }).enlaces).toEqual([]);
  });

  it('error conserva lo recibido', () => {
    const r = aplicarEvento(aplicarEvento(respuestaVacia(2), { tipo: 'texto', texto: 'Parcial' }), { tipo: 'error', code: 'motor_interrumpido' });
    expect(r).toMatchObject({ texto: 'Parcial', estado: 'error', error: { codigo: 'ASI-CORTE' } });
    expect(aplicarEvento(respuestaVacia(3), { tipo: 'error' } as EventoAsistente).error?.codigo).toBe('ASI-SRV');
  });

  it('anuncio al terminar: la respuesta en texto plano, el aviso de guía, la detención o el error', () => {
    const completa = { ...respuestaVacia(1), texto: '**Sí**, hoy\n- aplica', estado: 'completa' as const };
    expect(anuncioDeRespuesta(completa)).toBe('Respuesta del asistente: Sí, hoy aplica');
    expect(anuncioDeRespuesta({ ...completa, degradado: true })).toBe('Respuesta del asistente: Sí, hoy aplica Respuesta de la guía, sin inteligencia artificial.');
    expect(anuncioDeRespuesta({ ...completa, estado: 'detenida' })).toBe('Respuesta detenida.');
    expect(anuncioDeRespuesta({ ...completa, estado: 'error', error: mensajeDeError('red') })).toBe(
      'El asistente no pudo responder. No pudimos conectar con el asistente. Intenta de nuevo en un momento.',
    );
  });
});
