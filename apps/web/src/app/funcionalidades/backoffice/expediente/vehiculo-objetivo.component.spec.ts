import { TestBed } from '@angular/core/testing';

import type { VehiculoExpediente } from '../servicios/expediente.service';
import type { ComparacionVehiculo } from './comparacion-vehiculo.logica';
import { VehiculoObjetivoComponent } from './vehiculo-objetivo.component';
import { compararTipos } from './vehiculo.logica';

/**
 * CA-runt-comparador-alerta · ficha del vehículo objetivo. La tabla registral
 * (simulada) vs observado se muestra siempre que hay comparación; el aviso
 * `warning` solo aparece cuando hay un `discrepa`.
 */

function comparacion(resultado: 'coincide' | 'discrepa' | 'indeterminado'): ComparacionVehiculo {
  const base = { observado: 'x', registral: 'Y', resultado, confianzas: { observado: 0.9, registral: null } };
  return {
    color: { ...base },
    marca: { ...base, resultado },
    clase: { ...base, resultado: 'indeterminado' },
    fuente_ficha: 'mock',
  };
}

function vehiculo(c: ComparacionVehiculo): VehiculoExpediente {
  return {
    id: 'v', evidenciaId: 'e', esObjetivo: true, bbox: null, tipoVehiculo: 'carro',
    placa: null, placaLegible: true, placaConfianza: null, intentoEstado: 'no_intentada',
    comparacionVehiculo: c, fuenteFicha: c.fuente_ficha,
  };
}

async function pintar(c: ComparacionVehiculo | null): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(VehiculoObjetivoComponent);
  fixture.componentRef.setInput('comparacion', compararTipos([]));
  fixture.componentRef.setInput('vehiculo', c ? vehiculo(c) : null);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('VehiculoObjetivoComponent · comparación registral vs observado', () => {
  it('muestra la tabla con la etiqueta de ficha simulada y el aviso cuando discrepa', async () => {
    const raiz = await pintar(comparacion('discrepa'));
    expect(raiz.querySelector('[data-testid="comparacion-vehiculo"]')).not.toBeNull();
    expect(raiz.querySelector('[data-testid="comparacion-marca"]')?.getAttribute('data-resultado')).toBe('discrepa');
    const aviso = raiz.querySelector('[data-testid="aviso-discrepancia-vehiculo"]');
    expect(aviso).not.toBeNull();
    expect(aviso?.getAttribute('data-tono')).toBe('warning');
    expect(raiz.textContent).toContain('(registral, simulado)');
  });

  it('no muestra el aviso cuando todo es indeterminado', async () => {
    const raiz = await pintar(comparacion('indeterminado'));
    expect(raiz.querySelector('[data-testid="comparacion-vehiculo"]')).not.toBeNull();
    expect(raiz.querySelector('[data-testid="aviso-discrepancia-vehiculo"]')).toBeNull();
  });

  it('sin comparación no muestra tabla ni aviso', async () => {
    const raiz = await pintar(null);
    expect(raiz.querySelector('[data-testid="comparacion-vehiculo"]')).toBeNull();
    expect(raiz.querySelector('[data-testid="aviso-discrepancia-vehiculo"]')).toBeNull();
  });
});
