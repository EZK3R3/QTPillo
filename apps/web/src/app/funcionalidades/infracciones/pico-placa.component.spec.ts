import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { CatalogoService } from './catalogo.service';
import { PicoPlacaComponent } from './pico-placa.component';
import type { CiudadPicoPlaca, ReglaPicoPlaca } from './picoplaca';
import { ALMACEN_RECORDATORIO, type AlmacenRecordatorio } from './recordatorio-pico-placa.service';
import { CLAVE_RECORDATORIO } from './recordatorio.logica';

/** S8 (DA-41) — la consulta sigue sin persistir la placa; el recordatorio opcional guarda solo el dígito. */

const MEDELLIN: CiudadPicoPlaca = { codigo_dane: '05001', nombre: 'Medellín', timezone: 'America/Bogota' };
const REGLAS: ReglaPicoPlaca[] = [1, 2, 3, 4, 5].map((dia) => ({
  ciudad_id: '05001',
  tipo_vehiculo: 'carro',
  vigente_desde: '2026-08-03',
  vigente_hasta: '2026-12-31',
  dia_semana: dia,
  posicion_digito: 'ultimo',
  digitos: [1, 7],
  hora_inicio: '05:00:00',
  hora_fin: '20:00:00',
  aplica_dias_no_habiles: false,
  exenciones: [],
  fuente_normativa: 'Sintética',
  verificado: false,
  aplica: true,
}));

function montar() {
  const datos = new Map<string, string>();
  const almacen: AlmacenRecordatorio = { getItem: (k) => datos.get(k) ?? null, setItem: (k, v) => void datos.set(k, v), removeItem: (k) => void datos.delete(k) };
  const catalogo = {
    estadoPicoPlaca: signal('listo'),
    ciudades: signal([MEDELLIN]),
    reglas: signal(REGLAS),
    diasNoHabiles: signal([]),
    cargarPicoPlaca: vi.fn(async () => undefined),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: CatalogoService, useValue: catalogo }, { provide: ALMACEN_RECORDATORIO, useValue: almacen }],
  });
  const fixture = TestBed.createComponent(PicoPlacaComponent);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  const porTestid = (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const escribir = (id: string, valor: string, evento = 'input') => {
    const campo = porTestid(id) as HTMLInputElement;
    campo.value = valor;
    campo.dispatchEvent(new Event(evento));
    fixture.detectChanges();
  };
  return { fixture, raiz, porTestid, escribir, datos, catalogo };
}

describe('PicoPlacaComponent', () => {
  it('evalúa en vivo y ofrece recordar solo el dígito; el almacenamiento nunca tiene la placa', () => {
    const { porTestid, escribir, datos, catalogo, raiz } = montar();
    expect(catalogo.cargarPicoPlaca).toHaveBeenCalled();
    escribir('input-fecha', '2026-09-14');
    escribir('input-hora', '08:00');
    expect(porTestid('recordatorio-toggle')).toBeNull();
    escribir('input-placa', 'abc127');
    expect(porTestid('picoplaca-resultado')?.getAttribute('data-motivo')).toBe('aplica');
    expect(raiz.textContent).toContain('último dígito (7)');

    const casilla = porTestid('chk-recordar-digito') as HTMLInputElement;
    casilla.checked = true;
    casilla.dispatchEvent(new Event('change'));
    expect([...datos.keys()]).toEqual([CLAVE_RECORDATORIO]);
    expect(JSON.parse(datos.get(CLAVE_RECORDATORIO) ?? '{}')).toEqual({ digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro', ciudad: '05001' });
    expect([...datos.values()].join('').toUpperCase()).not.toContain('ABC127');
  });

  it('placa incompleta o inválida no ofrece recordar', () => {
    const { porTestid, escribir } = montar();
    escribir('input-fecha', '2026-09-14');
    escribir('input-hora', '08:00');
    escribir('input-placa', 'ABC');
    expect(porTestid('recordatorio-toggle')).toBeNull();
    escribir('input-placa', 'ABC12D');
    expect(porTestid('picoplaca-resultado')?.getAttribute('data-motivo')).toBe('placa_invalida');
    expect(porTestid('recordatorio-toggle')).toBeNull();
  });
});
