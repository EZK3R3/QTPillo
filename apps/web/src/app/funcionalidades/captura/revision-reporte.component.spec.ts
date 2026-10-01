import { TestBed } from '@angular/core/testing';

import type { DatosRevision } from './modelo';
import { RevisionReporteComponent } from './revision-reporte.component';

/** RD-02: la revisión muestra la elección de excluir las fotos del entrenamiento, parte de la del aviso y se cambia por reporte. */
describe('RevisionReporteComponent — entrenamiento', () => {
  async function montar(excluirPorDefecto: boolean) {
    const fixture = TestBed.createComponent(RevisionReporteComponent);
    fixture.componentRef.setInput('fotos', []);
    fixture.componentRef.setInput('excluirPorDefecto', excluirPorDefecto);
    const enviados: DatosRevision[] = [];
    fixture.componentInstance.enviar.subscribe((d) => enviados.push(d));
    fixture.detectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const refrescar = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    return { fixture, el, enviados, refrescar };
  }

  it('parte de «no excluir» y envía la elección cambiada para este reporte', async () => {
    const { fixture, el, enviados, refrescar } = await montar(false);
    const bloque = el.querySelector<HTMLElement>('[data-testid="revision-entrenamiento"]')!;
    const casilla = el.querySelector<HTMLInputElement>('[data-testid="chk-revision-excluir-fotos"]')!;
    expect(bloque.dataset['excluir']).toBe('false');
    expect(casilla.checked).toBe(false);
    expect(bloque.textContent).toContain('ayudarán a entrenar y mejorar el sistema');
    casilla.checked = true;
    casilla.dispatchEvent(new Event('change'));
    await refrescar();
    expect(bloque.dataset['excluir']).toBe('true');
    expect(bloque.textContent).toContain('no se usarán para entrenar');
    (fixture.componentInstance as unknown as { enviarReporte(): void }).enviarReporte();
    expect(enviados).toEqual([{ tipo_vehiculo: null, descripcion: '', excluir_fotos_entrenamiento: true }]);
  });

  it('con «excluir» en el aviso, la casilla llega marcada', async () => {
    const { el } = await montar(true);
    expect(el.querySelector<HTMLInputElement>('[data-testid="chk-revision-excluir-fotos"]')!.checked).toBe(true);
  });
});
