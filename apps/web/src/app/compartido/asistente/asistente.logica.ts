import type {
  AsistenteConsultaV1,
  ContextoAsistente,
  Llamada,
  MensajeAsistente,
  NombreHerramienta,
} from '@contratos/generated/ts/asistente_consulta.v1';
import type { AsistenteEventoV1, Enlace, Fuente, Motor } from '@contratos/generated/ts/asistente_evento.v1';

/**
 * Lógica pura del asistente conversacional (`compartido/asistente`): marco SSE, forma de los eventos
 * (`asistente_evento.v1`), ocultación de datos personales antes de enviar, recorte del historial, contexto de la pantalla,
 * sugerencias iniciales, destino de los enlaces y mensajes para la persona. Sin Angular, sin red y sin almacenamiento:
 * la conversación y el mapa de placas viven en la memoria del servicio.
 */

export type { NombreHerramienta, Llamada, MensajeAsistente, Enlace, Fuente, Motor };
export type EventoAsistente = AsistenteEventoV1;
export type ConsultaAsistente = AsistenteConsultaV1;
export type SuperficieAsistente = ContextoAsistente['superficie'];

/** Ruta de la API (services/api) que responde en streaming. */
export const RUTA_RESPUESTAS = '/v1/asistente/respuestas';
/** Largo máximo de una pregunta (el contrato). */
export const MAXIMO_PREGUNTA = 1000;
/** Desde aquí el campo muestra cuántos caracteres van. */
export const AVISO_CONTADOR = 800;
/** Historial que viaja en cada petición: como mucho 24 mensajes y menos de 48 KiB (el tope del servidor es 64 KiB). */
export const MAXIMO_MENSAJES = 24;
export const MAXIMO_BYTES_CONSULTA = 48 * 1024;
/** Tope de una respuesta anterior en el historial (el contrato). */
export const MAXIMO_TEXTO_RESPUESTA = 2500;
/** Tope del resultado serializado de una herramienta. */
export const MAXIMO_BYTES_RESULTADO = 4 * 1024;
/** Rondas de herramientas por pregunta (el servidor aplica el mismo tope). */
export const MAXIMO_RONDAS = 3;
/** Sin ningún dato del servidor durante este tiempo, la petición se corta. */
export const SILENCIO_MAXIMO_MS = 30_000;

export const HERRAMIENTAS: readonly NombreHerramienta[] = [
  'consultar_infracciones',
  'consultar_pico_y_placa',
  'verificar_expediente',
  'consultar_cifras_publicas',
];

/**
 * Herramientas que este build sabe ejecutar en el dispositivo: el catálogo, pico y placa y las cifras son del portal;
 * la verificación pública existe en las tres superficies. `ciudadanas` lo decide la superficie en compilación.
 */
export function herramientasDeclaradas(ciudadanas: boolean): NombreHerramienta[] {
  return ciudadanas ? [...HERRAMIENTAS] : ['verificar_expediente'];
}

// ---------------------------------------------------------------------------------------------
// Marco SSE (text/event-stream)
// ---------------------------------------------------------------------------------------------

/** Una línea sin fin más larga que esto no es un evento del contrato. */
export const MAXIMO_LINEA_SSE = 64 * 1024;

/**
 * Lector incremental de `text/event-stream`: recibe trozos arbitrarios (bytes o texto), decodifica UTF-8 en modo
 * flujo (un carácter partido entre dos trozos se une) y devuelve el `data` de cada evento completo (líneas `data:`
 * unidas con `\n`, terminado por una línea vacía). Ignora comentarios (`:`) y los campos `event`, `id` y `retry`.
 */
export class ParserSse {
  private readonly decodificador = new TextDecoder('utf-8');
  private pendiente = '';
  private datos: string[] = [];

  /** Añade un trozo y devuelve los eventos que quedaron completos. */
  alimentar(trozo: Uint8Array | string): string[] {
    this.pendiente += typeof trozo === 'string' ? trozo : this.decodificador.decode(trozo, { stream: true });
    return this.procesar(false);
  }

  /** Cierre del flujo: vacía el decodificador y entrega el último evento aunque le falte la línea vacía. */
  terminar(): string[] {
    this.pendiente += this.decodificador.decode();
    return this.procesar(true);
  }

  private procesar(final: boolean): string[] {
    const eventos: string[] = [];
    let texto = this.pendiente;
    // Un `\r` al final puede ser la primera mitad de un `\r\n` que llega en el trozo siguiente.
    const reserva = !final && texto.endsWith('\r') ? '\r' : '';
    if (reserva) texto = texto.slice(0, -1);
    const lineas = texto.split(/\r\n|\r|\n/);
    const incompleta = lineas.pop() ?? '';
    for (const linea of lineas) this.linea(linea, eventos);
    if (final) {
      if (incompleta) this.linea(incompleta, eventos);
      this.linea('', eventos);
      this.pendiente = '';
    } else {
      if (incompleta.length > MAXIMO_LINEA_SSE) throw new Error('sse_linea_demasiado_larga');
      this.pendiente = incompleta + reserva;
    }
    return eventos;
  }

  private linea(linea: string, eventos: string[]): void {
    if (linea === '') {
      if (this.datos.length) eventos.push(this.datos.join('\n'));
      this.datos = [];
      return;
    }
    if (linea.startsWith(':')) return;
    const separador = linea.indexOf(':');
    const campo = separador < 0 ? linea : linea.slice(0, separador);
    if (campo !== 'data') return;
    const valor = separador < 0 ? '' : linea.slice(separador + 1);
    this.datos.push(valor.startsWith(' ') ? valor.slice(1) : valor);
  }
}

// ---------------------------------------------------------------------------------------------
// Forma de los eventos (fallo cerrado: un evento fuera del contrato no se pinta)
// ---------------------------------------------------------------------------------------------

const ID_LLAMADA = /^[A-Za-z0-9_-]{1,64}$/;
const RUTA_INTERNA = /^\/[A-Za-z0-9/_.-]{0,159}$/;
const ID_FUENTE = /^[a-z0-9.-]{3,60}$/;
const CODIGO_ERROR = /^[a-z][a-z0-9_]{2,60}$/;
const VERSION_PROMPT = /^[a-f0-9]{12}$/;
const MOTIVOS_FIN: readonly string[] = ['completo', 'herramientas', 'degradado', 'limite_herramientas'];

type Objeto = Record<string, unknown>;

const esObjeto = (valor: unknown): valor is Objeto => typeof valor === 'object' && valor !== null && !Array.isArray(valor);
const soloClaves = (valor: Objeto, permitidas: readonly string[]): boolean => Object.keys(valor).every((c) => permitidas.includes(c));
const esTexto = (valor: unknown, minimo: number, maximo: number): valor is string =>
  typeof valor === 'string' && valor.length >= minimo && valor.length <= maximo;
const esLista = (valor: unknown, maximo: number, minimo = 0): valor is unknown[] =>
  Array.isArray(valor) && valor.length >= minimo && valor.length <= maximo;

export function esNombreHerramienta(valor: unknown): valor is NombreHerramienta {
  return typeof valor === 'string' && (HERRAMIENTAS as readonly string[]).includes(valor);
}

/** Llamada del contrato: id, herramienta conocida y hasta 8 argumentos escalares (textos de 60 caracteres o menos). */
export function esLlamada(valor: unknown): valor is Llamada {
  if (!esObjeto(valor) || !soloClaves(valor, ['id', 'nombre', 'argumentos'])) return false;
  const argumentos = valor['argumentos'];
  return (
    typeof valor['id'] === 'string' &&
    ID_LLAMADA.test(valor['id']) &&
    esNombreHerramienta(valor['nombre']) &&
    esObjeto(argumentos) &&
    Object.keys(argumentos).length <= 8 &&
    Object.values(argumentos).every(
      (v) => typeof v === 'boolean' || (typeof v === 'number' && Number.isInteger(v)) || (typeof v === 'string' && v.length <= 60),
    )
  );
}

const esEnlace = (valor: unknown): valor is Enlace =>
  esObjeto(valor) &&
  soloClaves(valor, ['ruta', 'etiqueta']) &&
  typeof valor['ruta'] === 'string' &&
  RUTA_INTERNA.test(valor['ruta']) &&
  esTexto(valor['etiqueta'], 1, 80);

const esFuente = (valor: unknown): valor is Fuente =>
  esObjeto(valor) &&
  soloClaves(valor, ['id', 'titulo']) &&
  typeof valor['id'] === 'string' &&
  ID_FUENTE.test(valor['id']) &&
  esTexto(valor['titulo'], 1, 80);

const esMotor = (valor: unknown): valor is Motor =>
  esObjeto(valor) &&
  soloClaves(valor, ['modelo', 'degradado', 'audiencia', 'prompt_version']) &&
  (valor['modelo'] === null || esTexto(valor['modelo'], 1, 60)) &&
  typeof valor['degradado'] === 'boolean' &&
  (valor['audiencia'] === 'publico' || valor['audiencia'] === 'personal') &&
  typeof valor['prompt_version'] === 'string' &&
  VERSION_PROMPT.test(valor['prompt_version']);

/** true si `valor` cumple `asistente_evento.v1` en los campos de su `tipo` y no trae otros. */
export function esEventoAsistente(valor: unknown): valor is EventoAsistente {
  if (!esObjeto(valor)) return false;
  switch (valor['tipo']) {
    case 'texto':
      return soloClaves(valor, ['tipo', 'texto']) && esTexto(valor['texto'], 1, 2000);
    case 'herramientas':
      return soloClaves(valor, ['tipo', 'llamadas']) && esLista(valor['llamadas'], 4, 1) && valor['llamadas'].every(esLlamada);
    case 'fin':
      return (
        soloClaves(valor, ['tipo', 'motivo', 'enlaces', 'sugerencias', 'fuentes', 'motor']) &&
        typeof valor['motivo'] === 'string' &&
        MOTIVOS_FIN.includes(valor['motivo']) &&
        esLista(valor['enlaces'], 4) &&
        valor['enlaces'].every(esEnlace) &&
        esLista(valor['sugerencias'], 3) &&
        valor['sugerencias'].every((s) => esTexto(s, 1, 120)) &&
        esLista(valor['fuentes'], 3) &&
        valor['fuentes'].every(esFuente) &&
        esMotor(valor['motor'])
      );
    case 'error':
      return (
        soloClaves(valor, ['tipo', 'code', 'detail']) &&
        typeof valor['code'] === 'string' &&
        CODIGO_ERROR.test(valor['code']) &&
        (valor['detail'] === undefined || esTexto(valor['detail'], 1, 300))
      );
    default:
      return false;
  }
}

/** El `data` de un evento SSE convertido en evento del contrato, o `null` si no es JSON o no cumple la forma. */
export function interpretarEvento(datos: string): EventoAsistente | null {
  try {
    const valor: unknown = JSON.parse(datos);
    return esEventoAsistente(valor) ? valor : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Ocultación de datos personales (misma tabla de casos que el dominio)
// ---------------------------------------------------------------------------------------------

/** Cuántos datos de cada clase se ocultaron. */
export interface ConteoOcultos {
  readonly placas: number;
  readonly correos: number;
  readonly telefonos: number;
  readonly documentos: number;
}

export interface TextoOculto {
  readonly texto: string;
  readonly conteos: ConteoOcultos;
}

/** Marcadores de placa recuperables en el dispositivo: `[PLACA_1]` … `[PLACA_9]`. */
export const MAXIMO_PLACAS = 9;
export const MARCADOR_PLACA = /^\[PLACA_[1-9]\]$/;

/**
 * Mapa en memoria entre cada placa escrita en la conversación y su marcador `[PLACA_n]`: la misma placa recibe siempre
 * el mismo marcador. Nunca sale del dispositivo ni se guarda: la herramienta de pico y placa lo usa para recuperar la
 * placa. Pasadas nueve placas distintas, el resto se oculta como `[PLACA]` sin posibilidad de recuperarse.
 */
export class MapaPlacas {
  private readonly porPlaca = new Map<string, string>();
  private readonly porMarcador = new Map<string, string>();

  /** Marcador de una placa (sin normalizar); `[PLACA]` cuando ya hay nueve. */
  marcadorPara(placa: string): string {
    const normal = normalizarPlacaTexto(placa);
    const existente = this.porPlaca.get(normal);
    if (existente) return existente;
    if (this.porPlaca.size >= MAXIMO_PLACAS) return '[PLACA]';
    const marcador = `[PLACA_${this.porPlaca.size + 1}]`;
    this.porPlaca.set(normal, marcador);
    this.porMarcador.set(marcador, normal);
    return marcador;
  }

  /** Placa normalizada (mayúsculas, sin separadores) de un marcador, o `null`. */
  resolver(marcador: string): string | null {
    return this.porMarcador.get(marcador) ?? null;
  }

  get tamano(): number {
    return this.porPlaca.size;
  }

  limpiar(): void {
    this.porPlaca.clear();
    this.porMarcador.clear();
  }
}

/** Mayúsculas y sin espacios, guiones ni signos (como `normalizarPlaca` de pico y placa). */
export function normalizarPlacaTexto(texto: string): string {
  return texto.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/*
 * Mismas expresiones y mismo orden que `packages/dominio/src/qtpillo_dominio/asistente/privacidad.py` (la tabla de casos
 * `packages/dominio/tests/fixtures/privacidad_casos.json` la comprueban las dos pruebas). `\w` de Python = letra, número
 * o `_`.
 */
const PALABRA = '\\p{L}\\p{N}_';
const EXPEDIENTE = /\bQTP-\d{4}-\d{6}\b/g;
const MARCA_WEB = /\[PLACA_[1-9]\]/g;
/** Lo apartado se marca con un carácter de uso privado que se retira de la entrada. */
const DELIMITADOR = '\uE000';
const RESERVA = /\uE000(\d+)\uE000/g;

type ClaseDato = keyof ConteoOcultos;

/** Una placa no tiene una letra o un dígito ASCII pegado antes ni después (un guion o un signo sí: `placa-ABC123`). */
const ANTES_PLACA = '(?<![A-Za-z0-9])';
const DESPUES_PLACA = '(?![A-Za-z0-9])';

/**
 * Placa en contexto, antes que las demás reglas: tras `placa` o `placas` (y opcionalmente `es`, `:`, `número`, `n°`,
 * `nº`, `no.`), `abc 123` o `abc 12d` con espacio y en cualquier caja. Sin ese contexto, con espacio y en minúsculas
 * choca con frases comunes («la moto con 125 cc»). Grupo 1: el contexto, que se conserva; grupo 2: la placa.
 */
const PLACA_EN_CONTEXTO = new RegExp(
  `${ANTES_PLACA}(placas?[ \\t]*(?:(?:es|:|n[úu]mero|n[°º]|no\\.)[ \\t]*)?)([A-Za-z]{3} \\d{3}|[A-Za-z]{3} \\d{2}[A-Za-z])${DESPUES_PLACA}`,
  'giu',
);

/**
 * Reglas en orden: correo → celular → documento (con puntos y seguido) → placa (carro `ABC123`/`ABC-123` y moto
 * `ABC12D`/`ABC-12D` en cualquier caja; con espacio, `ABC 123` y `ABC 12D` solo en mayúsculas).
 */
const REGLAS: readonly (readonly [ClaseDato, RegExp, string])[] = [
  ['correos', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '[correo]'],
  ['telefonos', new RegExp(`(?<![${PALABRA}$])(?:\\+?57[\\s.-]?)?3\\d{2}[\\s.-]?\\d{3}[\\s.-]?\\d{4}(?![${PALABRA}])`, 'gu'), '[telefono]'],
  ['documentos', new RegExp(`(?<![${PALABRA}$.,])(?<!\\$ )\\d{1,3}(?:\\.\\d{3}){2,3}(?![${PALABRA}.,]\\d|[${PALABRA}])`, 'gu'), '[documento]'],
  ['documentos', new RegExp(`(?<![${PALABRA}$.,])(?<!\\$ )\\d{7,10}(?![${PALABRA}]|[.,]\\d)`, 'gu'), '[documento]'],
  [
    'placas',
    new RegExp(`${ANTES_PLACA}(?:[A-Za-z]{3}-?\\d{3}|[A-Za-z]{3}-?\\d{2}[A-Za-z]|[A-Z]{3} \\d{3}|[A-Z]{3} \\d{2}[A-Z])${DESPUES_PLACA}`, 'g'),
    '[PLACA]',
  ],
];

/**
 * Oculta los datos personales de un texto antes de enviarlo: correos → `[correo]`; celulares de Colombia (con o sin
 * `+57`, con espacios, puntos o guiones) → `[telefono]`; documentos (`1.234.567` o de 7 a 10 dígitos) → `[documento]`;
 * placas de carro (`ABC123`, `abc-123`, `ABC 123`) y de moto (`ABC12D`, `abc-12d`, `ABC 12D`), y tras la palabra placa
 * también `abc 123` y `abc 12d` → `[PLACA_n]` con `placas` (recuperable en el dispositivo) o `[PLACA]` sin él. Números
 * de expediente `QTP-AAAA-NNNNNN`, montos con `$`, marcadores `[PLACA_n]` y números sueltos como el 123 quedan intactos.
 */
export function ocultarDatosPersonales(texto: string, placas?: MapaPlacas): TextoOculto {
  const conteos: Record<ClaseDato, number> = { placas: 0, correos: 0, telefonos: 0, documentos: 0 };
  const placa = (coincidencia: string): string => (placas ? placas.marcadorPara(coincidencia) : '[PLACA]');
  // Se apartan expedientes y marcadores para que ninguna regla los toque.
  const reservas: string[] = [];
  const apartar = (coincidencia: string): string => `${DELIMITADOR}${reservas.push(coincidencia) - 1}${DELIMITADOR}`;
  // Como el dominio, sin caracteres nulos en la salida.
  let salida = texto.split('\u0000').join('').split(DELIMITADOR).join('').replace(EXPEDIENTE, apartar).replace(MARCA_WEB, apartar);
  salida = salida.replace(PLACA_EN_CONTEXTO, (_m, contexto: string, encontrada: string) => {
    conteos.placas++;
    return contexto + placa(encontrada);
  });
  for (const [clase, patron, marca] of REGLAS) {
    salida = salida.replace(patron, (coincidencia) => {
      conteos[clase]++;
      return clase === 'placas' ? placa(coincidencia) : marca;
    });
  }
  return { texto: salida.replace(RESERVA, (_m, indice: string) => reservas[Number(indice)] ?? ''), conteos };
}

/** Nota discreta bajo la pregunta de la persona cuando se ocultó algo; `null` si no. */
export function notaDeOcultacion(conteos: ConteoOcultos): string | null {
  if (conteos.placas > 0) return 'Enviamos tu mensaje sin tu placa.';
  if (conteos.correos + conteos.telefonos + conteos.documentos > 0) return 'Enviamos tu mensaje sin tus datos personales.';
  return null;
}

/** Oculta los datos personales en todos los textos de un valor JSON (resultado de una herramienta). */
export function ocultarEnValor(valor: unknown): unknown {
  if (typeof valor === 'string') return ocultarDatosPersonales(valor).texto;
  if (Array.isArray(valor)) return valor.map(ocultarEnValor);
  if (esObjeto(valor)) return Object.fromEntries(Object.entries(valor).map(([clave, v]) => [clave, ocultarEnValor(v)]));
  return valor;
}

// ---------------------------------------------------------------------------------------------
// Consulta: contexto, historial y tamaños
// ---------------------------------------------------------------------------------------------

const codificador = new TextEncoder();

/** Bytes UTF-8 del JSON de un valor. */
export function bytesJson(valor: unknown): number {
  return codificador.encode(JSON.stringify(valor)).length;
}

const CARACTERES_RUTA = /[^A-Za-z0-9/_.-]/g;

/** Camino de la URL para el contexto: sin consulta ni fragmento, solo `A-Za-z0-9/_.-` y 121 caracteres como mucho. */
export function rutaDeContexto(url: string): string {
  const camino = (url.split(/[?#]/, 1)[0] ?? '').replace(CARACTERES_RUTA, '');
  const conBarra = camino.startsWith('/') ? camino : `/${camino}`;
  return conBarra.slice(0, 121);
}

/**
 * Historial que cabe en una consulta: como mucho `maximoMensajes` y menos de `maximoBytes` con el contexto. Se descartan
 * las preguntas más antiguas con todo lo que las siguió (respuestas, llamadas y resultados), de modo que el historial
 * siempre empieza por una pregunta y ninguna llamada queda sin su resultado. La última pregunta se conserva siempre.
 */
export function recortarHistorial(
  historial: readonly MensajeAsistente[],
  contexto: ContextoAsistente,
  maximoMensajes = MAXIMO_MENSAJES,
  maximoBytes = MAXIMO_BYTES_CONSULTA,
): MensajeAsistente[] {
  let mensajes = [...historial];
  const cabe = (lista: MensajeAsistente[]) => lista.length <= maximoMensajes && bytesJson({ mensajes: lista, contexto }) < maximoBytes;
  while (!cabe(mensajes)) {
    const siguiente = mensajes.findIndex((m, i) => i > 0 && m.rol === 'usuario');
    if (siguiente < 0) break;
    mensajes = mensajes.slice(siguiente);
  }
  while (mensajes.length > maximoMensajes) mensajes = mensajes.slice(1);
  return mensajes;
}

/** Cuerpo de `POST /v1/asistente/respuestas` con el historial recortado. */
export function construirConsulta(historial: readonly MensajeAsistente[], contexto: ContextoAsistente): ConsultaAsistente {
  return { mensajes: recortarHistorial(historial, contexto), contexto };
}

/** Respuesta anterior tal como viaja en el historial (texto acotado al contrato y llamadas si las hubo). */
export function mensajeRespuesta(texto: string, llamadas: readonly Llamada[] = []): MensajeAsistente {
  const acotado = texto.slice(0, MAXIMO_TEXTO_RESPUESTA);
  return llamadas.length ? { rol: 'asistente', texto: acotado, llamadas: [...llamadas] } : { rol: 'asistente', texto: acotado };
}

/**
 * Resultado de una herramienta acotado a `maximo` bytes: mientras no quepa, se quita el último elemento de la lista
 * más larga; si aun así no cabe (o no hay listas que recortar), queda un aviso de resultado demasiado grande.
 */
export function acotarResultado(resultado: Record<string, unknown>, maximo = MAXIMO_BYTES_RESULTADO): Record<string, unknown> {
  const copia = structuredClone(resultado);
  while (bytesJson(copia) > maximo) {
    const listas: unknown[][] = [];
    const recorrer = (valor: unknown): void => {
      if (Array.isArray(valor)) {
        if (valor.length) listas.push(valor);
        valor.forEach(recorrer);
      } else if (esObjeto(valor)) Object.values(valor).forEach(recorrer);
    };
    recorrer(copia);
    const mayor = listas.sort((a, b) => bytesJson(b) - bytesJson(a))[0];
    if (!mayor) return { disponible: false, motivo: 'resultado_demasiado_grande' };
    mayor.pop();
    copia['recortado'] = true;
  }
  return copia;
}

// ---------------------------------------------------------------------------------------------
// Enlaces de las respuestas
// ---------------------------------------------------------------------------------------------

/** Adónde lleva un enlace de una respuesta: una ruta de esta app (router) o una URL del portal en otro origen. */
export type DestinoAsistente = { readonly tipo: 'ruta'; readonly ruta: string } | { readonly tipo: 'enlace'; readonly href: string };

const RUTA_VERIFICACION_EXPEDIENTE = /^\/verificar\/QTP-\d{4}-\d{6}$/;

/** Ruta interna bien formada: empieza por una sola barra, sin segmentos `.` ni `..` y con los caracteres del contrato. */
export function esRutaInterna(ruta: string): boolean {
  return RUTA_INTERNA.test(ruta) && !ruta.startsWith('//') && !ruta.split('/').some((s) => s === '.' || s === '..');
}

/** Rutas que existen en el build `backoffice` (DA-54): el backoffice, el acceso y la verificación pública. */
export function existeEnBackoffice(ruta: string): boolean {
  return /^\/(?:backoffice|entrar|verificar)(?:\/|$)/.test(ruta);
}

/**
 * Destino de una ruta que propone el asistente. En `portal` y `todo` navega el router (los guards deciden). En
 * `backoffice`, una ruta ciudadana no existe: abre el portal (`PUBLIC_PORTAL_URL` + ruta) o, sin él, no se enlaza.
 */
export function destinoDeRuta(ruta: string, superficie: SuperficieAsistente, urlPortal: string): DestinoAsistente | null {
  if (!esRutaInterna(ruta)) return null;
  if (superficie !== 'backoffice' || existeEnBackoffice(ruta)) return { tipo: 'ruta', ruta };
  const portal = urlPortal.trim().replace(/\/+$/, '');
  return portal.startsWith('https://') ? { tipo: 'enlace', href: `${portal}${ruta}` } : null;
}

/**
 * Política de los enlaces dentro del texto de una respuesta: solo las rutas que el servidor devolvió en `fin.enlaces`
 * (permitidas para la audiencia y la superficie) y `/verificar/QTP-AAAA-NNNNNN`. Una URL externa, otro esquema o una
 * ruta no permitida quedan como texto plano. Mientras la respuesta llega (sin `fin`), ningún enlace está activo.
 */
export function politicaDeRespuesta(
  permitidas: readonly string[],
  superficie: SuperficieAsistente,
  urlPortal: string,
): (destino: string) => DestinoAsistente | null {
  const conjunto = new Set(permitidas);
  return (destino) =>
    conjunto.has(destino) || RUTA_VERIFICACION_EXPEDIENTE.test(destino) ? destinoDeRuta(destino, superficie, urlPortal) : null;
}

// ---------------------------------------------------------------------------------------------
// Texto de la interfaz
// ---------------------------------------------------------------------------------------------

/** Lo que la persona ve mientras corre una herramienta en su dispositivo. */
export const TEXTO_HERRAMIENTA: Readonly<Record<NombreHerramienta, string>> = {
  consultar_infracciones: 'Consultando el catálogo de infracciones…',
  consultar_pico_y_placa: 'Calculando pico y placa en tu teléfono. Tu placa no sale de él.',
  verificar_expediente: 'Consultando la verificación pública…',
  consultar_cifras_publicas: 'Consultando las cifras públicas…',
};

const SUGERENCIAS_PERSONAL: readonly string[] = [
  '¿Qué reviso antes de aprobar un reporte?',
  '¿Cuándo debo devolver un reporte?',
  '¿Cómo verifico la cadena de custodia de un expediente?',
];

/** Sugerencias por prefijo de ruta, en orden: gana el primer prefijo que casa. */
const SUGERENCIAS_POR_RUTA: readonly (readonly [RegExp, readonly string[]])[] = [
  [
    /^\/infracciones\/pico-y-placa(?:\/|$)/,
    ['¿Tengo pico y placa hoy en Bogotá?', '¿Qué dígitos tienen pico y placa esta semana en Medellín?', '¿Las motos tienen pico y placa?'],
  ],
  [
    /^\/infracciones(?:\/|$)/,
    ['¿Cuánto cuesta la multa por estacionar en un sitio prohibido?', '¿Qué infracción es no usar casco en moto?', '¿Tengo pico y placa hoy en Medellín?'],
  ],
  [
    /^\/verificar(?:\/|$)/,
    ['¿Cómo verifico un expediente?', '¿Qué significa que la cadena de custodia esté íntegra?', '¿Qué datos muestra la verificación pública?'],
  ],
  [/^\/mis-reportes(?:\/|$)/, ['¿Qué significa el estado de mi reporte?', '¿Cuánto tarda la revisión de un reporte?', '¿QTPillo pone la multa?']],
  [
    /^\/(?:privacidad|mi-cuenta|terminos)(?:\/|$)/,
    ['¿Qué datos guardan cuando reporto?', '¿Cómo ejerzo mis derechos sobre mis datos?', '¿Se guarda esta conversación?'],
  ],
  [/^\/transparencia(?:\/|$)/, ['¿Cuántos reportes se han aprobado?', '¿Cuánto tarda en decidirse un reporte?', '¿Por qué algunas cifras no se muestran?']],
  [/^\/como-funciona(?:\/|$)/, ['¿Cuáles son los pasos para reportar?', '¿Qué fotos sirven como evidencia?', '¿Quién decide si un reporte se aprueba?']],
];

const SUGERENCIAS_INICIO: readonly string[] = ['¿Cómo reporto una infracción?', '¿Qué pasa después de enviar mi reporte?', '¿Tengo pico y placa hoy?'];

/** Tres preguntas para empezar según la pantalla; en la interfaz del backoffice, las del personal. */
export function sugerenciasIniciales(ruta: string, interfazPersonal: boolean): readonly string[] {
  if (interfazPersonal) return SUGERENCIAS_PERSONAL;
  return SUGERENCIAS_POR_RUTA.find(([patron]) => patron.test(ruta))?.[1] ?? SUGERENCIAS_INICIO;
}

/** Texto sin marcas de Markdown (para escuchar y copiar): sin `**`, enlaces por su texto y sin viñetas ni números. */
export function textoPlanoDeMarkdown(md: string): string {
  return md
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((linea) =>
      linea
        .trim()
        .replace(/^#{1,6}\s+/, '')
        .replace(/^(?:[-*]|\d{1,3}[.)])\s+/, '')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'),
    )
    .filter(Boolean)
    .join('\n');
}

/** Error de una respuesta tal como lo ve la persona: mensaje humano, código corto de soporte y si tiene sentido reintentar. */
export interface ErrorAsistente {
  readonly mensaje: string;
  readonly codigo: string;
  readonly reintentable: boolean;
}

/**
 * Traduce el `code` de un problema de la API, de un evento `error` o de la red al mensaje de la persona. `status` es el
 * HTTP (0 fuera de HTTP); `reintentarEn`, los segundos de `Retry-After`.
 */
export function mensajeDeError(code: string, status = 0, reintentarEn: number | null = null): ErrorAsistente {
  if (code === 'limite_asistente' || status === 429) {
    const espera = reintentarEn !== null && reintentarEn > 0 ? `en ${reintentarEn} ${reintentarEn === 1 ? 'segundo' : 'segundos'}` : 'en un momento';
    return { mensaje: `Hiciste muchas preguntas seguidas. Intenta de nuevo ${espera}.`, codigo: 'ASI-LIMITE', reintentable: false };
  }
  if (code === 'asistente_ocupado') {
    return { mensaje: 'El asistente está atendiendo muchas preguntas. Intenta de nuevo en unos segundos.', codigo: 'ASI-OCUPADO', reintentable: true };
  }
  if (code === 'sin_red') return { mensaje: 'No hay conexión a internet. Revisa tu conexión e intenta de nuevo.', codigo: 'ASI-RED', reintentable: true };
  if (code === 'red') return { mensaje: 'No pudimos conectar con el asistente. Intenta de nuevo en un momento.', codigo: 'ASI-CONEXION', reintentable: true };
  if (code === 'sin_respuesta') {
    return { mensaje: 'El asistente tardó demasiado en responder. Intenta de nuevo.', codigo: 'ASI-TIEMPO', reintentable: true };
  }
  if (code === 'motor_interrumpido' || code === 'respuesta_incompleta') {
    return { mensaje: 'La respuesta se cortó. Conservamos lo que alcanzó a llegar; puedes intentar de nuevo.', codigo: 'ASI-CORTE', reintentable: true };
  }
  if (code === 'respuesta_invalida') {
    return { mensaje: 'Recibimos una respuesta que no pudimos leer. Intenta de nuevo.', codigo: 'ASI-FORMA', reintentable: true };
  }
  if (code === 'demasiadas_rondas') {
    return { mensaje: 'No pudimos completar la consulta. Intenta preguntarlo de otra forma.', codigo: 'ASI-RONDAS', reintentable: false };
  }
  if (code === 'cuerpo_demasiado_grande' || status === 413) {
    return { mensaje: 'La conversación es demasiado larga. Empieza una nueva conversación.', codigo: 'ASI-TAMANO', reintentable: false };
  }
  if (status === 422 || status === 400) {
    return { mensaje: 'No pudimos procesar tu pregunta. Empieza una nueva conversación e intenta de nuevo.', codigo: 'ASI-SOLICITUD', reintentable: false };
  }
  if (code === 'asistente_no_configurado') {
    return { mensaje: 'El asistente no está disponible en esta instalación.', codigo: 'ASI-NO-CONFIG', reintentable: false };
  }
  return { mensaje: 'El asistente no está disponible ahora. Intenta de nuevo en un momento.', codigo: 'ASI-SRV', reintentable: true };
}

/** Segundos de una cabecera `Retry-After` en segundos (entero ≥ 0); `null` si falta o no es un número. */
export function segundosDeEspera(cabecera: string | null): number | null {
  if (cabecera === null || !/^\s*\d{1,6}\s*$/.test(cabecera)) return null;
  return Number(cabecera.trim());
}

// ---------------------------------------------------------------------------------------------
// Estado de la conversación
// ---------------------------------------------------------------------------------------------

/** Pregunta de la persona: su texto original (solo en pantalla) y la nota si se ocultó algo al enviar. */
export interface PreguntaUi {
  readonly id: number;
  readonly rol: 'persona';
  readonly texto: string;
  readonly nota: string | null;
}

export type EstadoRespuesta = 'esperando' | 'transmitiendo' | 'herramienta' | 'completa' | 'detenida' | 'error';

/** Respuesta del asistente en pantalla. */
export interface RespuestaUi {
  readonly id: number;
  readonly rol: 'asistente';
  readonly texto: string;
  readonly estado: EstadoRespuesta;
  readonly herramienta: NombreHerramienta | null;
  readonly enlaces: readonly Enlace[];
  readonly fuentes: readonly Fuente[];
  readonly sugerencias: readonly string[];
  readonly degradado: boolean;
  readonly error: ErrorAsistente | null;
}

export type MensajeUi = PreguntaUi | RespuestaUi;

export function respuestaVacia(id: number): RespuestaUi {
  return { id, rol: 'asistente', texto: '', estado: 'esperando', herramienta: null, enlaces: [], fuentes: [], sugerencias: [], degradado: false, error: null };
}

/**
 * Aplica un evento a la respuesta en pantalla: `texto` se añade, `fin` la cierra con enlaces, fuentes, sugerencias y el
 * aviso de guía sin IA (salvo `herramientas`, que la deja esperando la siguiente ronda) y `error` la cierra
 * conservando lo recibido. `herramientas` no cambia la respuesta: el servicio ejecuta las llamadas.
 */
export function aplicarEvento(respuesta: RespuestaUi, evento: EventoAsistente): RespuestaUi {
  switch (evento.tipo) {
    case 'texto':
      return { ...respuesta, texto: respuesta.texto + (evento.texto ?? ''), estado: 'transmitiendo', herramienta: null };
    case 'fin':
      if (evento.motivo === 'herramientas') return respuesta;
      return {
        ...respuesta,
        estado: 'completa',
        herramienta: null,
        enlaces: evento.enlaces ?? [],
        fuentes: evento.fuentes ?? [],
        sugerencias: evento.sugerencias ?? [],
        degradado: evento.motor?.degradado === true,
      };
    case 'error':
      return { ...respuesta, estado: 'error', herramienta: null, error: mensajeDeError(evento.code ?? 'error') };
    default:
      return respuesta;
  }
}

/** Texto que se anuncia al terminar una respuesta (nunca por fragmento). */
export function anuncioDeRespuesta(respuesta: RespuestaUi): string {
  if (respuesta.estado === 'error' && respuesta.error) return `El asistente no pudo responder. ${respuesta.error.mensaje}`;
  if (respuesta.estado === 'detenida') return 'Respuesta detenida.';
  const texto = textoPlanoDeMarkdown(respuesta.texto).replace(/\n/g, ' ');
  const guia = respuesta.degradado ? ' Respuesta de la guía, sin inteligencia artificial.' : '';
  return `Respuesta del asistente: ${texto}${guia}`;
}
