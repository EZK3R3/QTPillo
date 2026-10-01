import type { VehiculoExpediente } from '../servicios/expediente.service';
import { atributosDiscrepantes, type ComparacionVehiculo } from './comparacion-vehiculo.logica';
import { expedienteCompleto } from './expediente.fixtures';
import { alertasPrimerVistazo } from './resumen.logica';

/**
 * CA-runt-comparador-alerta · alerta de primer vistazo. Un `discrepa` produce un
 * aviso `warning` NO bloqueante hacia `exp-vehiculo`; un `indeterminado` no alerta.
 * El microcopy ordena revisión humana y prohíbe afirmar falsedad o clonación.
 */

function comparacion(resultado: 'coincide' | 'discrepa' | 'indeterminado', _atributo = 'marca'): ComparacionVehiculo {
  const base = { observado: 'x', registral: 'Y', resultado, confianzas: null };
  return {
    color: { ...base, resultado: 'indeterminado' },
    marca: { ...base },
    clase: { ...base, resultado: 'indeterminado' },
    fuente_ficha: 'mock',
  };
}

function vehiculo(c: ComparacionVehiculo | null): VehiculoExpediente {
  return {
    id: 'v', evidenciaId: 'e', esObjetivo: true, bbox: null, tipoVehiculo: 'carro',
    placa: null, placaLegible: true, placaConfianza: null, intentoEstado: 'no_intentada',
    comparacionVehiculo: c, fuenteFicha: c?.fuente_ficha ?? null,
  };
}

function expedienteCon(c: ComparacionVehiculo | null) {
  return expedienteCompleto({ vehiculos: [vehiculo(c)] });
}

function alertas(c: ComparacionVehiculo | null) {
  return alertasPrimerVistazo(expedienteCon(c), {}, []);
}

describe('alertasPrimerVistazo · discrepancia de vehículo', () => {
  it('un atributo discrepante produce un aviso warning hacia exp-vehiculo', () => {
    const encontradas = alertas(comparacion('discrepa'));
    const aviso = encontradas.find((a) => a.categoria === 'vehiculo-discrepancia');
    expect(aviso).toBeDefined();
    expect(aviso?.destino).toBe('exp-vehiculo');
    expect(aviso?.requiereAtencion).toBe(true);
    expect(aviso?.causa).toContain('marca');
  });

  it('indeterminado no genera aviso de discrepancia', () => {
    const encontradas = alertas(comparacion('indeterminado'));
    expect(encontradas.some((a) => a.categoria === 'vehiculo-discrepancia')).toBe(false);
  });

  it('sin comparación no genera aviso', () => {
    expect(alertas(null).some((a) => a.categoria === 'vehiculo-discrepancia')).toBe(false);
  });

  it('el microcopy ordena revisión humana y prohíbe afirmar falsedad o clonación', () => {
    const aviso = alertas(comparacion('discrepa')).find((a) => a.categoria === 'vehiculo-discrepancia');
    expect(aviso?.accion).toContain('Revisá la evidencia y la información registral antes de decidir.');
    // Prohibición explícita: la diferencia NO demuestra falsedad ni clonación.
    expect(aviso?.accion).toContain('no demuestra que la foto sea falsa ni que la placa esté clonada');
  });

  it('un solo atributo discrepante reporta una única alerta', () => {
    const c = comparacion('discrepa');
    expect(atributosDiscrepantes(c)).toEqual(['marca']);
    expect(alertas(c).filter((a) => a.categoria === 'vehiculo-discrepancia')).toHaveLength(1);
  });
});
