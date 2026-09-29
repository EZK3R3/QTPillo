import type { EChartsCoreOption } from 'echarts/core';

/**
 * Paleta de las gráficas leída de los tokens `--qx-*` vigentes (claro, oscuro o alto contraste). Aquí no hay ningún
 * color literal: los valores salen de `getComputedStyle(document.documentElement)` y cambian con el tema.
 */
export interface PaletaGraficas {
  /** Cinco series categóricas en orden fijo (`--qx-grafica-1..5`: azul, naranja, turquesa, morado, verde). */
  readonly categorica: readonly string[];
  /** Series de fondo, «otros» y referencias (`--qx-grafica-contexto`, el gris del texto secundario). */
  readonly contexto: string;
  /** Seis clases de la rampa de calor (`--qx-mapa-sec-1..6`), de la más cercana al fondo a la más intensa. */
  readonly secuencial: readonly string[];
  readonly texto: string;
  readonly textoSecundario: string;
  readonly borde: string;
  readonly fondo: string;
  readonly fuente: string;
}

/** Orden fijo: la serie N es siempre `--qx-grafica-N` (el color sigue a la entidad). Los colores de estado no son series. */
export const TOKENS_CATEGORICOS = ['--qx-grafica-1', '--qx-grafica-2', '--qx-grafica-3', '--qx-grafica-4', '--qx-grafica-5'] as const;

export const TOKEN_CONTEXTO = '--qx-grafica-contexto';

export const TOKENS_SECUENCIALES = ['--qx-mapa-sec-1', '--qx-mapa-sec-2', '--qx-mapa-sec-3', '--qx-mapa-sec-4', '--qx-mapa-sec-5', '--qx-mapa-sec-6'] as const;

export const TOKENS_BASE = {
  texto: '--qx-text',
  textoSecundario: '--qx-text-muted',
  borde: '--qx-border-soft',
  fondo: '--qx-bg',
  fuente: '--qx-font',
} as const;

/** Nombre de la serie que agrupa varias entidades sin color propio (en `--qx-grafica-contexto`). */
export const NOMBRE_OTROS = 'Otros';

/**
 * Posición de color de una entidad por su CLAVE (DA-81): su lugar en `orden`, el orden canónico de todas las entidades
 * posibles de la dimensión (no solo de las que se ven). Las cinco primeras llevan `--qx-grafica-1..5`; las demás, o una
 * clave fuera de `orden`, `null` (gris de contexto). Así un filtro que oculta entidades nunca repinta a las que quedan.
 */
export function indiceColorEntidad(clave: string, orden: readonly string[]): number | null {
  const i = orden.indexOf(clave);
  return i >= 0 && i < TOKENS_CATEGORICOS.length ? i : null;
}

/** Color de una entidad por su clave (`indiceColorEntidad`); sin color propio, el gris de contexto. */
export function colorEntidad(clave: string, orden: readonly string[], paleta: Pick<PaletaGraficas, 'categorica' | 'contexto'>): string {
  const i = indiceColorEntidad(clave, orden);
  return i === null ? paleta.contexto : (paleta.categorica[i] ?? paleta.contexto);
}

/** Medidas de las marcas (diseno-marca §3.5): barras ≤ 24 px con esquina de 4 px, líneas de 2 px, marcadores ≥ 8 px. */
export const MARCAS = { anchoBarraMax: 24, radioBarra: 4, grosorLinea: 2, marcador: 8, anilloMarcador: 2 } as const;

/** Lo mínimo de `CSSStyleDeclaration` que hace falta para leer un token. */
export type EstiloTokens = Pick<CSSStyleDeclaration, 'getPropertyValue'>;

/** Lee la paleta de un estilo calculado (normalmente el de `<html>`). Valores recortados; sin hex propios. */
export function leerPaletaGraficas(estilo: EstiloTokens): PaletaGraficas {
  const leer = (token: string): string => estilo.getPropertyValue(token).trim();
  return {
    categorica: TOKENS_CATEGORICOS.map(leer),
    contexto: leer(TOKEN_CONTEXTO),
    secuencial: TOKENS_SECUENCIALES.map(leer),
    texto: leer(TOKENS_BASE.texto),
    textoSecundario: leer(TOKENS_BASE.textoSecundario),
    borde: leer(TOKENS_BASE.borde),
    fondo: leer(TOKENS_BASE.fondo),
    fuente: leer(TOKENS_BASE.fuente),
  };
}

/**
 * Opciones comunes a toda gráfica: colores de la paleta, tipografía de marca, `aria` con `decal` (patrones
 * que distinguen las series sin depender del color), sin animación cuando la persona pide movimiento
 * reducido (en su dispositivo o en los ajustes de accesibilidad: `PreferenciasAccesibilidadService.movimientoReducido`),
 * fondo transparente para heredar la superficie y tooltip con fondo, borde y texto del tema. Cada gráfica añade sus
 * series encima.
 */
export function opcionesBase(paleta: PaletaGraficas, movimientoReducido: boolean): EChartsCoreOption {
  return {
    color: [...paleta.categorica],
    backgroundColor: 'transparent',
    animation: !movimientoReducido,
    textStyle: { fontFamily: paleta.fuente, color: paleta.texto },
    aria: { enabled: true, decal: { show: true } },
    grid: { left: 8, right: 8, top: 40, bottom: 8, containLabel: true },
    legend: { textStyle: { color: paleta.textoSecundario } },
    tooltip: {
      backgroundColor: paleta.fondo,
      borderColor: paleta.borde,
      borderWidth: 1,
      textStyle: { color: paleta.texto, fontFamily: paleta.fuente },
    },
  };
}

/**
 * Estilo de los ejes que declare una gráfica: línea, marcas y rejilla de 1 px sólidas (nunca discontinuas) en
 * `--qx-border-soft`, un paso sobre la superficie, y etiquetas y nombre en el texto secundario. Solo colores y
 * grosor: si cada línea se muestra lo decide ECharts según el tipo de eje o la propia gráfica.
 */
export function estiloEjes(paleta: Pick<PaletaGraficas, 'borde' | 'textoSecundario'>): EChartsCoreOption {
  const linea = () => ({ lineStyle: { color: paleta.borde, width: 1, type: 'solid' } });
  return {
    axisLine: linea(),
    axisTick: linea(),
    splitLine: linea(),
    axisLabel: { color: paleta.textoSecundario },
    nameTextStyle: { color: paleta.textoSecundario },
  };
}

/** Barra de hasta 24 px con la esquina de 4 px solo en el extremo del dato (arriba o, en horizontal, a la derecha). */
export function estiloSerieBarra(horizontal = false): EChartsCoreOption {
  const r = MARCAS.radioBarra;
  return { barMaxWidth: MARCAS.anchoBarraMax, itemStyle: { borderRadius: horizontal ? [0, r, r, 0] : [r, r, 0, 0] } };
}

/** Línea de 2 px con marcadores de 8 px y un anillo de 2 px del color de la superficie. */
export function estiloSerieLinea(paleta: Pick<PaletaGraficas, 'fondo'>): EChartsCoreOption {
  return {
    lineStyle: { width: MARCAS.grosorLinea },
    symbolSize: MARCAS.marcador,
    itemStyle: { borderColor: paleta.fondo, borderWidth: MARCAS.anilloMarcador },
  };
}

/** Claves de la base que se combinan en profundidad con las de la gráfica (su tooltip propio conserva el del tema). */
const CLAVES_PROFUNDAS = ['tooltip', 'grid', 'legend', 'aria', 'textStyle'] as const;
const CLAVES_EJES = ['xAxis', 'yAxis'] as const;
/** Margen superior del lienzo cuando no hay leyenda que dejarle sitio. */
const MARGEN_SIN_LEYENDA = 16;

type Objeto = Record<string, unknown>;

/** Objeto literal (no arreglo, función, fecha ni instancia de clase). */
export function esObjetoPlano(valor: unknown): valor is Objeto {
  if (typeof valor !== 'object' || valor === null) return false;
  const prototipo = Object.getPrototypeOf(valor);
  return prototipo === Object.prototype || prototipo === null;
}

/** Combinación profunda sin mutar: los objetos se combinan clave a clave; arreglos, funciones y escalares de `propio` mandan. */
export function fusionarProfundo(base: Objeto, propio: Objeto): Objeto {
  const salida: Objeto = { ...base };
  for (const [clave, valor] of Object.entries(propio)) {
    if (valor === undefined) continue;
    const previo = salida[clave];
    salida[clave] = esObjetoPlano(previo) && esObjetoPlano(valor) ? fusionarProfundo(previo, valor) : valor;
  }
  return salida;
}

/** `propio` sobre `base`; si `propio` es un arreglo (varios ejes o leyendas), cada elemento se combina con `base`. */
function combinarValor(base: unknown, propio: unknown): unknown {
  if (!esObjetoPlano(base)) return propio;
  if (Array.isArray(propio)) return propio.map((p: unknown) => (esObjetoPlano(p) ? fusionarProfundo(base, p) : p));
  return esObjetoPlano(propio) ? fusionarProfundo(base, propio) : propio;
}

/** Series que declara la gráfica (un objeto cuenta como una). */
function contarSeries(series: unknown): number {
  if (Array.isArray(series)) return series.length;
  return series ? 1 : 0;
}

/**
 * Combina la base con las opciones propias de una gráfica. Las propias mandan clave a clave, salvo `tooltip`, `grid`,
 * `legend`, `aria` y `textStyle`, que se combinan en profundidad (un `tooltip: { trigger: 'axis' }` conserva el fondo,
 * el borde y el texto del tema). Con `ejes` (normalmente `estiloEjes(paleta)`), cada `xAxis`/`yAxis` que declare la
 * gráfica, objeto o arreglo, se combina sobre ese estilo; una gráfica sin ejes (un mapa) no recibe ninguno. La leyenda
 * se muestra solo con dos series o más, salvo que la gráfica declare `legend.show` (o un arreglo de leyendas); sin
 * leyenda el lienzo sube al margen de 16 px si la gráfica no fija `grid.top`. No muta las entradas.
 */
export function combinarOpciones(base: EChartsCoreOption, propias: EChartsCoreOption, ejes: EChartsCoreOption | null = null): EChartsCoreOption {
  const salida: Objeto = { ...base, ...propias };
  for (const clave of CLAVES_PROFUNDAS) {
    if (clave in base && propias[clave] !== undefined) salida[clave] = combinarValor(base[clave], propias[clave]);
  }
  if (ejes) {
    for (const clave of CLAVES_EJES) {
      if (propias[clave] !== undefined) salida[clave] = combinarValor(ejes, propias[clave]);
    }
  }
  const leyendaPropia = propias['legend'];
  const declarada = Array.isArray(leyendaPropia) || (esObjetoPlano(leyendaPropia) && leyendaPropia['show'] !== undefined);
  if (!declarada && esObjetoPlano(salida['legend'])) {
    const mostrar = contarSeries(propias['series']) >= 2;
    salida['legend'] = { ...salida['legend'], show: mostrar };
    const gridPropio = propias['grid'];
    const topPropio = esObjetoPlano(gridPropio) && gridPropio['top'] !== undefined;
    if (!mostrar && !topPropio && esObjetoPlano(salida['grid'])) salida['grid'] = { ...salida['grid'], top: MARGEN_SIN_LEYENDA };
  }
  return salida;
}

/**
 * Impone la etiqueta accesible de ECharts sobre las opciones ya combinadas: `aria.label.description` es el
 * resumen en español y se conservan `enabled` y `decal` (vengan de la base o de la propia gráfica, como el
 * mapa que apaga el decal). Sin esto ECharts escribe en el contenedor su descripción automática en inglés
 * («This is a chart with type Map…», con series internas como `__limite__`) y pisa el `aria-label` de
 * `qx-grafica`. Con un resumen vacío apaga la etiqueta automática para no exponer nada. No muta la entrada.
 */
export function describirAria(opciones: EChartsCoreOption, resumen: string): EChartsCoreOption {
  const aria = (opciones['aria'] ?? {}) as Record<string, unknown>;
  const label = resumen ? { enabled: true, description: resumen } : { enabled: false };
  return { ...opciones, aria: { ...aria, label } };
}
