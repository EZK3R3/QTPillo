/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type EventoUso =
  EventoVista | EventoCaptura | EventoError | EventoVital | EventoAccesibilidad | EventoVerificacion;

/**
 * Lote de medición de uso que la interfaz ciudadana envía a public.registrar_eventos_uso(jsonb) con la clave anon y sin el JWT de la persona, solo si la persona permitió la medición (DA-65). Una visita es una carga de la app: visita_id es aleatorio por carga y no se guarda en el dispositivo. Sin IP, User-Agent, identificadores de reporte, expediente o persona, coordenadas ni texto libre: ruta es el patrón de una lista cerrada (los parámetros quedan como :id y :expediente; una ruta fuera de la lista es otra) y un error es un código de la interfaz. Cada evento lleva exactamente los campos de su tipo (oneOf de objetos cerrados, sin $ref: la base usa este archivo como literal de json_matches_schema). La base fija recibido_en, repite en plpgsql la coherencia por tipo (vital con metrica y valor, error con codigo, captura con paso, accesibilidad con preferencia, verificacion con resultado) y descarta sin error lo que supera los topes diario y por visita.
 */
export interface EventosUsoV1 {
  version: 1;
  /**
   * UUID v4 en minúsculas (crypto.randomUUID()) generado al cargar la app; identifica la carga, no a la persona.
   */
  visita_id: string;
  /**
   * qtpillo-pwa/<versión de package.json>, el mismo valor que cliente_version de la ingesta.
   */
  cliente_version: string;
  contexto: ContextoVisita;
  /**
   * De 1 a 50 eventos por lote. ms_desde_carga: milisegundos enteros desde la carga de la app (performance.now() redondeado), nunca un instante absoluto.
   *
   * @minItems 1
   * @maxItems 50
   */
  eventos: EventoUso[];
}
/**
 * Contexto grueso de la visita, común a todos los eventos del lote. superficie: build de la interfaz ciudadana (el backoffice no se mide); plataforma: por navigator.userAgentData.platform o el User-Agent grueso, nunca el User-Agent completo; modo: app si la ventana es standalone (instalada), navegador si es una pestaña; pantalla: por el ancho de la ventana.
 */
export interface ContextoVisita {
  superficie: "portal" | "todo";
  plataforma: "android" | "ios" | "escritorio" | "otra";
  modo: "app" | "navegador";
  pantalla: "movil" | "tableta" | "escritorio";
}
/**
 * Navegación a una ruta (NavigationEnd).
 */
export interface EventoVista {
  tipo: "vista";
  ruta:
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
  ms_desde_carga: number;
}
/**
 * Paso alcanzado en el flujo de captura.
 */
export interface EventoCaptura {
  tipo: "captura";
  ruta:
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
  ms_desde_carga: number;
  paso:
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
}
/**
 * Error mostrado por la interfaz, como código estable de la UI (por ejemplo CAP-FALLO); nunca el texto del error ni el de la base.
 */
export interface EventoError {
  tipo: "error";
  ruta:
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
  ms_desde_carga: number;
  codigo: string;
}
/**
 * Web Vital medido con la biblioteca web-vitals: valor en milisegundos, salvo CLS, que no tiene unidad.
 */
export interface EventoVital {
  tipo: "vital";
  ruta:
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
  ms_desde_carga: number;
  metrica: "LCP" | "INP" | "CLS" | "FCP" | "TTFB";
  valor: number;
}
/**
 * Preferencia de accesibilidad activa: una por preferencia al iniciar la visita y otra cada vez que la persona activa una.
 */
export interface EventoAccesibilidad {
  tipo: "accesibilidad";
  ruta:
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
  ms_desde_carga: number;
  preferencia:
    | "texto_grande"
    | "texto_muy_grande"
    | "texto_maximo"
    | "contraste_alto"
    | "espaciado_amplio"
    | "enlaces_subrayados"
    | "movimiento_reducido"
    | "lectura_facil"
    | "lector_voz";
}
/**
 * Resultado de /verificar: integra o alterada según cadena.integra de verificacion_expediente.v1, no_encontrado o error; nunca el estado ni el número del expediente.
 */
export interface EventoVerificacion {
  tipo: "verificacion";
  ruta:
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
  ms_desde_carga: number;
  resultado: "integra" | "alterada" | "no_encontrado" | "error";
}
