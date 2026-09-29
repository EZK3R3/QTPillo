/** Destino por defecto tras entrar. */
export const DESTINO_POR_DEFECTO = '/backoffice';

/** Mensaje único del enlace mágico: igual exista o no la cuenta. */
export const MENSAJE_ENLACE_ENVIADO =
  'Si el correo tiene acceso al backoffice, te enviamos un enlace para entrar. Revisa tu bandeja de entrada.';

/**
 * Código del error propio de `/entrar` que no viene de Auth: el traspaso rechazado (DA-40). Los errores de Auth los
 * traduce `credenciales.logica.ts` (`traducirErrorEntrada` y `resultadoEnvioNeutro`, vía `errorEntradaPersonal` y
 * `errorEnlaceEntrar` de `entrar.component.ts`).
 */
export type CodigoErrorAcceso = 'ACC-TRASPASO';

export interface ErrorAccesoHumano {
  readonly codigo: CodigoErrorAcceso;
  readonly mensaje: string;
}

/**
 * Traspaso de sesión rechazado (DA-40): el acceso desde el portal venció (más de 120 s), llegó incompleto o Auth
 * no aceptó el token (ya usado o revocado). No dice cuál: la persona solo necesita entrar de nuevo.
 */
export const ERROR_TRASPASO: ErrorAccesoHumano = {
  codigo: 'ACC-TRASPASO',
  mensaje: 'No pudimos continuar tu sesión desde el portal: el acceso venció o ya se usó. Entra de nuevo con tu correo.',
};

/**
 * `volver` solo acepta rutas internas de la app: empieza por una sola `/`, sin esquema, sin
 * barra invertida, sin caracteres de control y sin volver a `/entrar`. Cualquier otra cosa → defecto.
 * Evita la redirección abierta a un dominio ajeno.
 */
export function destinoSeguro(volver: string | null | undefined, porDefecto = DESTINO_POR_DEFECTO): string {
  const valor = (volver ?? '').trim();
  if (!valor.startsWith('/') || valor.startsWith('//') || valor.includes('\\')) return porDefecto;
  for (let i = 0; i < valor.length; i++) {
    const codigo = valor.charCodeAt(i);
    if (codigo < 32 || codigo === 127) return porDefecto;
  }
  if (/^\/[a-z][a-z0-9+.-]*:/i.test(valor)) return porDefecto;
  if (valor === '/entrar' || valor.startsWith('/entrar?') || valor.startsWith('/entrar/')) return porDefecto;
  return valor;
}

export function correoValido(correo: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo.trim());
}
