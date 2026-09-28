/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type Dia = string;
export type Conteo = number;
export type Ruta =
  | "/"
  | "/reportar"
  | "/mis-reportes"
  | "/mis-reportes/:id"
  | "/mis-reportes/:id/comprobante"
  | "/mi-cuenta"
  | "/infracciones"
  | "/infracciones/pico-y-placa"
  | "/infracciones/transparencia"
  | "/verificar"
  | "/verificar/:expediente"
  | "/privacidad"
  | "/privacidad/politica"
  | "/terminos"
  | "/derechos-de-autor"
  | "/accesibilidad"
  | "/como-funciona"
  | "/transparencia"
  | "/contacto"
  | "/mapa-del-sitio"
  | "otra";
export type Paso =
  | "abrir"
  | "aviso_aceptado"
  | "camara_concedida"
  | "camara_denegada"
  | "foto_tomada"
  | "vehiculo_detector"
  | "vehiculo_manual"
  | "envio_directo"
  | "envio_en_cola"
  | "envio_confirmado";
export type Metrica = "LCP" | "INP" | "CLS" | "FCP" | "TTFB";
export type Preferencia =
  | "texto_grande"
  | "texto_muy_grande"
  | "texto_maximo"
  | "contraste_alto"
  | "espaciado_amplio"
  | "enlaces_subrayados"
  | "movimiento_reducido"
  | "lectura_facil"
  | "lector_voz";
export type Resultado = "integra" | "alterada" | "no_encontrado" | "error";

/**
 * Métricas de uso de la interfaz ciudadana para la pestaña Uso de la app de /backoffice/metricas: salida de public.metricas_uso(p_desde, p_hasta), que solo ejecutan validador y administrador, calculada sobre public.eventos_uso (lotes eventos_uso.v1). Solo cuentan las visitas que permitieron la medición; una visita es una carga de la app (visita_id distinto), no una persona. Días en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días (los eventos se conservan 90 días). Las listas cerradas de ruta, paso, métrica, preferencia y resultado son las de eventos_uso.v1.
 */
export interface MetricasUsoV1 {
  version: 1;
  desde: Dia;
  hasta: Dia;
  generado_en: string;
  /**
   * Visitas del rango: total, por día (un elemento por día del rango, en orden ascendente, también los días sin visitas) y su reparto por plataforma, modo y pantalla del contexto de la visita.
   */
  visitas: {
    total: Conteo;
    /**
     * @minItems 1
     * @maxItems 366
     */
    por_dia: {
      dia: Dia;
      visitas: Conteo;
    }[];
    por_plataforma: {
      android: Conteo;
      ios: Conteo;
      escritorio: Conteo;
      otra: Conteo;
    };
    por_modo: {
      app: Conteo;
      navegador: Conteo;
    };
    por_pantalla: {
      movil: Conteo;
      tableta: Conteo;
      escritorio: Conteo;
    };
  };
  /**
   * Eventos vista por patrón de ruta. Sin repetir ruta; una ruta ausente vale 0.
   *
   * @maxItems 21
   */
  vistas: {
    ruta: Ruta;
    n: Conteo;
  }[];
  /**
   * Visitas que alcanzaron cada paso de la captura. Sin repetir paso; un paso ausente vale 0.
   *
   * @maxItems 10
   */
  embudo_captura: {
    paso: Paso;
    visitas: Conteo;
  }[];
  /**
   * Percentil 75 (percentile_cont(0.75)) de cada Web Vital por ruta, en milisegundos salvo CLS, que no tiene unidad; n es el número de mediciones. Solo pares con mediciones, sin repetir el par.
   *
   * @maxItems 105
   */
  vitales: {
    metrica: Metrica;
    ruta: Ruta;
    p75: number;
    n: number;
  }[];
  /**
   * Eventos error por código de la interfaz, de mayor a menor; como máximo los 100 más frecuentes.
   *
   * @maxItems 100
   */
  errores: {
    codigo: string;
    n: Conteo;
  }[];
  /**
   * Visitas con cada preferencia de accesibilidad activa (adopción). Sin repetir preferencia; una preferencia ausente vale 0.
   *
   * @maxItems 9
   */
  accesibilidad: {
    preferencia: Preferencia;
    visitas: Conteo;
  }[];
  /**
   * Eventos verificacion por resultado. Sin repetir resultado; un resultado ausente vale 0.
   *
   * @maxItems 4
   */
  verificacion: {
    resultado: Resultado;
    n: Conteo;
  }[];
}
