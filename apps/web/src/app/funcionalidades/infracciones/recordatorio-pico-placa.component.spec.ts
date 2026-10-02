import { signal, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { CatalogoService, type EstadoCarga } from './catalogo.service';
import type { CiudadPicoPlaca, DiaNoHabil, ReglaPicoPlaca } from './picoplaca';
import { RecordatorioPicoPlacaComponent } from './recordatorio-pico-placa.component';
import { RecordatorioPicoPlacaService } from './recordatorio-pico-placa.service';
import { RecordatorioToggleComponent } from './recordatorio-toggle.component';
import type { RecordatorioDigito } from './recordatorio.logica';

/** S8 / S9 (DA-41) — semáforo de la portada sin placa; sin recordatorio no se pide el catálogo; toggle opcional. */

const MEDELLIN: CiudadPicoPlaca = { codigo_dane: '05001', nombre: 'Medellín', timezone: 'America/Bogota' };
const TODOS_LOS_DIAS = [1, 2, 3, 4, 5, 6, 7];
const reglaDelDia = (dia: number, parcial: Partial<ReglaPicoPlaca> = {}): ReglaPicoPlaca => ({
  ciudad_id: '05001',
  tipo_vehiculo: 'carro',
  vigente_desde: '2000-01-01',
  vigente_hasta: null,
  dia_semana: dia,
  posicion_digito: 'ultimo',
  digitos: [7],
  hora_inicio: '00:00:00',
  hora_fin: '23:59:59',
  aplica_dias_no_habiles: false,
  exenciones: [],
  fuente_normativa: 'Sintética',
  verificado: false,
  aplica: true,
  ...parcial,
});
const RECORDATORIO: RecordatorioDigito = { digito: 7, posicion: 'ultimo', tipo_vehiculo: 'carro', ciudad: '05001' };

function montar(op: { recordatorio: RecordatorioDigito | null; estado?: EstadoCarga; reglas?: ReglaPicoPlaca[]; dias?: DiaNoHabil[] }) {
  const recordatorio = signal(op.recordatorio);
  const servicio = { recordatorio: recordatorio.asReadonly(), guardar: vi.fn((r: RecordatorioDigito) => recordatorio.set(r)), olvidar: vi.fn(() => recordatorio.set(null)) };
  const estado = signal<EstadoCarga>(op.estado ?? 'listo');
  const catalogo = {
    estadoPicoPlaca: estado,
    ciudades: signal([MEDELLIN]),
    reglas: signal(op.reglas ?? TODOS_LOS_DIAS.map((d) => reglaDelDia(d))),
    diasNoHabiles: signal(op.dias ?? []),
    cargarPicoPlaca: vi.fn(async () => undefined),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: RecordatorioPicoPlacaService, useValue: servicio }, { provide: CatalogoService, useValue: catalogo }],
  });
  return { servicio, catalogo, estado, recordatorio };
}

function pintar<T>(tipo: Type<T>) {
  const fixture = TestBed.createComponent(tipo);
  fixture.detectChanges();
  const raiz = fixture.nativeElement as HTMLElement;
  return { fixture, raiz, porTestid: (id: string) => raiz.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
}

describe('qx-recordatorio-pico-placa (portada)', () => {
  it('sin recordatorio no pinta nada y no pide el catálogo (S9)', async () => {
    const { catalogo } = montar({ recordatorio: null });
    const { fixture, porTestid } = pintar(RecordatorioPicoPlacaComponent);
    await fixture.whenStable();
    expect(porTestid('recordatorio-pico-placa')).toBeNull();
    expect(catalogo.cargarPicoPlaca).not.toHaveBeenCalled();
  });

  it('con recordatorio pide el catálogo y dice el horario de hoy para el dígito, sin placa', async () => {
    const { catalogo } = montar({ recordatorio: RECORDATORIO });
    const { fixture, porTestid, raiz } = pintar(RecordatorioPicoPlacaComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(catalogo.cargarPicoPlaca).toHaveBeenCalledTimes(1);
    const tarjeta = porTestid('recordatorio-pico-placa');
    expect(tarjeta?.getAttribute('data-tono')).toBe('restringe');
    expect(tarjeta?.getAttribute('data-motivo')).toBe('aplica');
    expect(raiz.textContent).toContain('Hoy tu dígito 7 tiene pico y placa de 0:00 a 23:59');
    expect(raiz.textContent).toContain('Medellín');
    expect(raiz.textContent).not.toMatch(/[A-Z]{3}\d{3}/);
    expect(porTestid('lnk-recordatorio-detalle')?.getAttribute('href')).toBe('/infracciones/pico-y-placa');
  });

  it('dígito no restringido → «Hoy no tienes pico y placa»; festivo → «es festivo»', async () => {
    montar({ recordatorio: { ...RECORDATORIO, digito: 3 } });
    const libre = pintar(RecordatorioPicoPlacaComponent);
    await libre.fixture.whenStable();
    libre.fixture.detectChanges();
    expect(libre.porTestid('recordatorio-pico-placa')?.getAttribute('data-motivo')).toBe('digito_no_restringido');
    expect(libre.raiz.textContent).toContain('Hoy no tienes pico y placa');

    TestBed.resetTestingModule();
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
    montar({ recordatorio: RECORDATORIO, dias: [{ fecha: hoy, ciudad_id: null, descripcion: 'Festivo sintético', fuente_normativa: 'x', verificado: true }] });
    const festivo = pintar(RecordatorioPicoPlacaComponent);
    await festivo.fixture.whenStable();
    festivo.fixture.detectChanges();
    expect(festivo.porTestid('recordatorio-pico-placa')?.getAttribute('data-motivo')).toBe('dia_no_habil');
    expect(festivo.raiz.textContent).toContain('es festivo');
  });

  it('sin conexión para el catálogo lo dice, y con otra posición queda neutro', async () => {
    const { estado } = montar({ recordatorio: RECORDATORIO, estado: 'sin_conexion' });
    const { fixture, porTestid, raiz } = pintar(RecordatorioPicoPlacaComponent);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(porTestid('recordatorio-pico-placa')?.getAttribute('data-tono')).toBe('neutral');
    expect(raiz.textContent).toContain('Sin conexión para consultar');
    estado.set('cargando');
    fixture.detectChanges();
    expect(raiz.textContent).toContain('Consultando');

    TestBed.resetTestingModule();
    montar({ recordatorio: { ...RECORDATORIO, posicion: 'primero' } });
    const otra = pintar(RecordatorioPicoPlacaComponent);
    await otra.fixture.whenStable();
    otra.fixture.detectChanges();
    expect(otra.porTestid('recordatorio-pico-placa')?.getAttribute('data-motivo')).toBe('digito_desconocido');
    expect(otra.raiz.textContent).toContain('No encontramos una regla vigente para hoy');
  });

  it('reevalúa cada minuto y libera el temporizador al destruirse', async () => {
    vi.useFakeTimers();
    const limpiar = vi.spyOn(globalThis, 'clearInterval');
    try {
      montar({ recordatorio: RECORDATORIO });
      const { fixture, porTestid } = pintar(RecordatorioPicoPlacaComponent);
      vi.advanceTimersByTime(60_000);
      fixture.detectChanges();
      expect(porTestid('recordatorio-pico-placa')).not.toBeNull();
      fixture.destroy();
      expect(limpiar).toHaveBeenCalled();
    } finally {
      limpiar.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe('qx-recordatorio-toggle (pico y placa)', () => {
  it('sin candidato ni recordatorio no aparece', () => {
    montar({ recordatorio: null });
    const { porTestid } = pintar(RecordatorioToggleComponent);
    expect(porTestid('recordatorio-toggle')).toBeNull();
  });

  it('marcar guarda el candidato; «Olvidar» y desmarcar lo borran', () => {
    const { servicio } = montar({ recordatorio: null });
    const { fixture, porTestid, raiz } = pintar(RecordatorioToggleComponent);
    fixture.componentRef.setInput('candidato', RECORDATORIO);
    fixture.detectChanges();
    const casilla = porTestid('chk-recordar-digito') as HTMLInputElement;
    expect(casilla.checked).toBe(false);
    expect(raiz.textContent).toContain('último dígito (7)');
    expect(raiz.textContent).toContain('La placa nunca se guarda');
    casilla.checked = true;
    casilla.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(servicio.guardar).toHaveBeenCalledWith(RECORDATORIO);
    expect(porTestid('recordatorio-guardado')?.textContent).toContain('7');
    expect(porTestid('btn-actualizar-digito')).toBeNull();

    porTestid('btn-olvidar-digito')?.click();
    fixture.detectChanges();
    expect(servicio.olvidar).toHaveBeenCalledTimes(1);
    expect(porTestid('recordatorio-guardado')).toBeNull();

    casilla.checked = true;
    casilla.dispatchEvent(new Event('change'));
    casilla.checked = false;
    casilla.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(servicio.olvidar).toHaveBeenCalledTimes(2);
  });

  it('con otro dígito guardado ofrece reemplazarlo; sin candidato solo deja olvidar', () => {
    const { servicio } = montar({ recordatorio: { ...RECORDATORIO, digito: 3 } });
    const { fixture, porTestid, raiz } = pintar(RecordatorioToggleComponent);
    expect(porTestid('recordatorio-guardado')?.textContent).toContain('3');
    expect(raiz.textContent).toContain('Solo guardamos un dígito');
    expect(porTestid('btn-actualizar-digito')).toBeNull();
    fixture.componentRef.setInput('candidato', RECORDATORIO);
    fixture.detectChanges();
    porTestid('btn-actualizar-digito')?.click();
    fixture.detectChanges();
    expect(servicio.guardar).toHaveBeenCalledWith(RECORDATORIO);
    expect(porTestid('btn-actualizar-digito')).toBeNull();
  });
});
