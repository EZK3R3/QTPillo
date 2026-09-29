import { DOCUMENT } from '@angular/common';
import { InjectionToken, inject } from '@angular/core';

/** Entrega un archivo de texto al navegador (Blob + enlace con `download`); los specs lo sustituyen. */
export type DescargarArchivo = (nombre: string, contenido: string, tipo: string) => void;

/**
 * Descarga local, sin red: crea un `Blob`, lo ofrece con un enlace `download` que se pulsa y se retira, y libera la URL
 * en la siguiente vuelta. Lo usan el CSV del mapa territorial y el de `qx-tabla-datos`.
 */
export const DESCARGAR_ARCHIVO = new InjectionToken<DescargarArchivo>('DESCARGAR_ARCHIVO', {
  providedIn: 'root',
  factory: () => {
    const documento = inject(DOCUMENT);
    return (nombre, contenido, tipo) => {
      const url = URL.createObjectURL(new Blob([contenido], { type: tipo }));
      const enlace = documento.createElement('a');
      enlace.href = url;
      enlace.download = nombre;
      documento.body.appendChild(enlace);
      enlace.click();
      enlace.remove();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    };
  },
});
