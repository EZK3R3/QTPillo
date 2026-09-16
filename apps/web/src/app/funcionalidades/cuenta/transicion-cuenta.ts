import { effect, untracked, type EffectRef } from '@angular/core';

import type { SesionService } from '../../compartido/clientes/sesion.service';
import { transicionCuenta, type InstanteSesion, type TransicionCuenta } from './cuenta.logica';

/** Lo que se lee de la sesión: las tres señales derivadas de `SesionService.usuario()`. */
export type LecturaSesion = Pick<SesionService, 'uid' | 'tieneSesion' | 'esAnonimo'>;

/** Foto de la sesión actual: con cuenta si hay sesión y no es anónima. */
export function instanteSesion(sesion: LecturaSesion): InstanteSesion {
  return { conCuenta: sesion.tieneSesion() && !sesion.esAnonimo(), uid: sesion.uid() };
}

/**
 * Llama a `reaccion` cada vez que la sesión pasa a una cuenta con correo (`transicionCuenta`). Es el camino para que
 * una pantalla sepa que se confirmó el correo o se entró con la cuenta: `SesionService.verificarCodigo` cambia la
 * sesión antes de resolver y ese cambio suele retirar el formulario que lo pidió, así que el output de
 * `qx-form-codigo` no es fiable para el padre. La primera lectura solo fija el punto de partida: abrir la pantalla
 * con la cuenta ya creada no es una transición. Se crea en un contexto de inyección (constructor) y vive lo que el
 * componente; `reaccion` corre fuera del seguimiento de señales.
 */
export function alTransitarCuenta(sesion: LecturaSesion, reaccion: (transicion: TransicionCuenta) => void): EffectRef {
  let previo: InstanteSesion | null = null;
  return effect(() => {
    const actual = instanteSesion(sesion);
    const anterior = previo;
    previo = actual;
    const transicion = anterior ? transicionCuenta(anterior, actual) : null;
    if (transicion) untracked(() => reaccion(transicion));
  });
}
