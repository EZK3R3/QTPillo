import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CAPTURA_ROUTES } from './captura.routes';
import { ReportarComponent } from './reportar.component';

/**
 * T1 — la ruta legacy `/reportar/vigilancia` se eliminó (CA-vigilancia-captura-directa): el modo Vigilancia
 * vive embebido dentro de Reportar. La raíz sigue montando Reportar.
 */
describe('CAPTURA_ROUTES — ruta legacy de vigilancia eliminada', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it('la raíz sigue montando Reportar y `vigilancia` ya no es una ruta', () => {
    expect(CAPTURA_ROUTES.find((r) => r.path === '')?.component).toBe(ReportarComponent);
    expect(CAPTURA_ROUTES.find((r) => r.path === 'vigilancia')).toBeUndefined();
    expect(CAPTURA_ROUTES.some((r) => (r.path ?? '').includes('vigilancia'))).toBe(false);
  });
});
