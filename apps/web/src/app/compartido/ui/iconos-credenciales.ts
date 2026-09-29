/**
 * Íconos del acceso con cuenta (DA-76): el campo de contraseña (`qx-campo-contrasena`: «Mostrar» y las comprobaciones)
 * y los enlaces de la cuenta ciudadana (`qx-panel-acceso`, `qx-invitacion-cuenta`). Trazados de Lucide (ISC,
 * © Lucide Contributors; los mismos que entrega `@ng-icons/lucide` 36) copiados sin el atributo `xmlns`.
 *
 * Por qué no se importan de `@ng-icons/lucide`: ese paquete es un único módulo que comparte el bundle inicial, y todo
 * ícono que usa un chunk diferido acaba en el inicial (web.md §2). Aquí viven solo en los chunks diferidos de esas
 * pantallas. Los que ya pinta el shell (`lucideListChecks`, `lucideShieldCheck`) se siguen importando del paquete.
 * Para añadir uno, copiar su cadena de `ng-icons-lucide.mjs` sin `xmlns`.
 */

/** lucideEye: «Mostrar» con la contraseña oculta. */
export const qxMostrar =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"></path><circle cx="12" cy="12" r="3"></circle></svg>';
/** lucideEyeOff: «Mostrar» con la contraseña visible (`aria-pressed="true"`). */
export const qxOcultar =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"></path><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"></path><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"></path><path d="m2 2 20 20"></path></svg>';
/** lucideCircleCheck: comprobación que se cumple. */
export const qxCumple =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="12" cy="12" r="10"></circle><path d="m9 12 2 2 4-4"></path></svg>';
/** lucideCircleX: comprobación que no se cumple. */
export const qxNoCumple =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="12" cy="12" r="10"></circle><path d="m15 9-6 6"></path><path d="m9 9 6 6"></path></svg>';
/** lucideCircle: comprobación aún sin evaluar. */
export const qxSinComprobar =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="12" cy="12" r="10"></circle></svg>';
/** lucideLogIn: «Iniciar sesión» / «Ya tengo cuenta». */
export const qxIniciarSesion =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="m10 17 5-5-5-5"></path><path d="M15 12H3"></path><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"></path></svg>';
/** lucideUserPlus: «Crear cuenta». */
export const qxCrearCuenta =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><line x1="19" x2="19" y1="8" y2="14"></line><line x1="22" x2="16" y1="11" y2="11"></line></svg>';
/** lucideUserRound: la cuenta de la persona. */
export const qxPersona =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><circle cx="12" cy="8" r="5"></circle><path d="M20 21a8 8 0 0 0-16 0"></path></svg>';
/** lucideMail: correo por confirmar. */
export const qxCorreo =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"></path><rect x="2" y="4" width="20" height="16" rx="2"></rect></svg>';
/** lucideSmartphone: reportes ligados a este teléfono (sesión anónima). */
export const qxTelefono =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:var(--ng-icon__stroke-width, 2)"><rect width="14" height="20" x="5" y="2" rx="2" ry="2"></rect><path d="M12 18h.01"></path></svg>';
