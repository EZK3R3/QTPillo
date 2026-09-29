import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';

import { DESCARGAR_ARCHIVO } from './descargar-archivo';

describe('DESCARGAR_ARCHIVO', () => {
  it('entrega el texto como Blob con un enlace de descarga que se retira y libera la URL en la siguiente vuelta', async () => {
    const crear = vi.fn((_blob: Blob) => 'blob:prueba');
    const liberar = vi.fn();
    const original = { crear: URL.createObjectURL, liberar: URL.revokeObjectURL };
    URL.createObjectURL = crear;
    URL.revokeObjectURL = liberar;
    const clics: string[] = [];
    const espia = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clics.push(`${this.download}|${this.getAttribute('href')}`);
    });
    try {
      TestBed.inject(DESCARGAR_ARCHIVO)('tabla.csv', 'a,b', 'text/csv;charset=utf-8');
      expect(clics).toEqual(['tabla.csv|blob:prueba']);
      expect(crear.mock.calls[0]![0].type).toBe('text/csv;charset=utf-8');
      expect(document.querySelector('a[download="tabla.csv"]')).toBeNull();
      expect(liberar).not.toHaveBeenCalled();
      await new Promise((resolver) => setTimeout(resolver, 0));
      expect(liberar).toHaveBeenCalledWith('blob:prueba');
    } finally {
      espia.mockRestore();
      URL.createObjectURL = original.crear;
      URL.revokeObjectURL = original.liberar;
    }
  });
});
