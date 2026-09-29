import type { EChartsCoreOption } from 'echarts/core';

/**
 * Paleta de las gráficas leída de los tokens `--qx-*` vigentes (claro u oscuro). Aquí no hay ningún color
 * literal: los valores salen de `getComputedStyle(document.documentElement)` y cambian con el tema.
 */
export interface PaletaGraficas {
  /** Seis series categóricas: enlace, info, éxito, aviso, peligro y neutro (todas con variante oscura). */
  readonly categorica: readonly string[];
  /** Tres paradas del mapa de calor, de «cerca del fondo» a «intenso». */
  readonly secuencial: readonly string[];
  readonly texto: string;
  readonly textoSecundario: string;
  readonly borde: string;
  readonly fondo: string;
  readonly fuente: string;
}

export const TOKENS_CATEGORICOS = [
  '--qx-text-link',
  '--qx-info',
  '--qx-success',
  '--qx-warning',
  '--qx-danger',
  '--qx-neutral',
] as const;

export const TOKENS_SECUENCIALES = ['--qx-info-bg', '--qx-cyan', '--qx-info'] as const;

export const TOKENS_BASE = {
  texto: '--qx-text',
  textoSecundario: '--qx-text-muted',
  borde: '--qx-border-soft',
  fondo: '--qx-bg',
  fuente: '--qx-font',
} as const;

/** Lo mínimo de `CSSStyleDeclaration` que hace falta para leer un token. */
export type EstiloTokens = Pick<CSSStyleDeclaration, 'getPropertyValue'>;

/** Lee la paleta de un estilo calculado (normalmente el de `<html>`). Valores recortados; sin hex propios. */
export function leerPaletaGraficas(estilo: EstiloTokens): PaletaGraficas {
  const leer = (token: string): string => estilo.getPropertyValue(token).trim();
  return {
    categorica: TOKENS_CATEGORICOS.map(leer),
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
 * reducido (en su dispositivo o en los ajustes de accesibilidad: `PreferenciasAccesibilidadService.movimientoReducido`)
 * y fondo transparente para heredar la superficie. Cada gráfica añade sus series encima.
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
      textStyle: { color: paleta.texto },
    },
  };
}

/**
 * Combina la base con las opciones propias de una gráfica. Las propias mandan clave a clave, salvo `grid` y
 * `legend`, que se fusionan en profundidad (la base aporta sus valores por defecto y las propias pisan solo
 * las claves que definen). Así una gráfica de serie única puede apagar la leyenda (`legend: { show: false }`)
 * sin perder el `textStyle` de marca de la base, y una multi-serie puede reservar banda (`legend: { show: true,
 * top: 0 }` + `grid.top`) sin borrar el resto de la rejilla. No muta las entradas.
 */
export function combinarOpciones(base: EChartsCoreOption, propias: EChartsCoreOption): EChartsCoreOption {
  const combinadas = { ...base, ...propias } as Record<string, unknown>;
  for (const clave of ['grid', 'legend'] as const) {
    const deBase = (base as Record<string, unknown>)[clave];
    const dePropias = (propias as Record<string, unknown>)[clave];
    if (deBase !== undefined || dePropias !== undefined) {
      combinadas[clave] = {
        ...(deBase as Record<string, unknown> | undefined),
        ...(dePropias as Record<string, unknown> | undefined),
      };
    }
  }
  return combinadas as EChartsCoreOption;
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
